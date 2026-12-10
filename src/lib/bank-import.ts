import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { categories, merchantRules, transactions } from "@/lib/schema";
import type { TrueLayerTransaction } from "@/lib/truelayer";
import { AmbiguousMerchantError, displayedMerchantKey } from "@/lib/chat-merchant";
import { looksLikeTransfer, merchantKey, suggestCategory } from "@/lib/categorize";

const UNCATEGORIZED = "Uncategorized";
const CHUNK = 200;

type Executor = Pick<typeof db, "select" | "insert" | "update">;

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function findUncategorizedIds(userId: number, ex: Executor) {
  return ex.select({ id: categories.id }).from(categories)
    .where(and(eq(categories.userId, userId), eq(categories.name, UNCATEGORIZED)));
}

/** Imports need a real category ID. Serialize only its first creation for this user. */
export async function getOrCreateUncategorizedId(userId: number): Promise<number> {
  const [existing] = await findUncategorizedIds(userId, db);
  if (existing) return existing.id;
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(71025, ${userId}::int)`);
    const [current] = await findUncategorizedIds(userId, tx);
    if (current) return current.id;
    const [created] = await tx.insert(categories)
      .values({ userId, name: UNCATEGORIZED, type: "expense", color: "#94a3b8", icon: "tag" })
      .returning({ id: categories.id });
    return created.id;
  });
}

export interface ImportResult {
  /** New transactions stored. */
  imported: number;
  /** Of those, how many got a real category (not Uncategorized / transfer). */
  categorized: number;
}

/**
 * Stores bank transactions for one account, skipping ones already imported,
 * and categorizes each: the user's remembered merchant rules first, then
 * keyword rules and the bank's own classification, else "Uncategorized".
 * Used by both the connect callback and the manual sync.
 */
export async function importBankTransactions(params: {
  userId: number;
  accountId: number;
  bankTransactions: TrueLayerTransaction[];
}): Promise<ImportResult> {
  const { userId, accountId, bankTransactions } = params;
  if (bankTransactions.length === 0) return { imported: 0, categorized: 0 };

  // Which of these were imported before? One query per chunk, not one per transaction.
  const seen = new Set<string>();
  for (const part of chunks(bankTransactions.map((t) => t.transaction_id), 500)) {
    const rows = await db
      .select({ externalId: transactions.externalId })
      .from(transactions)
      .where(and(eq(transactions.userId, userId), inArray(transactions.externalId, part)));
    for (const r of rows) if (r.externalId) seen.add(r.externalId);
  }

  const fresh = bankTransactions.filter((t) => {
    if (seen.has(t.transaction_id)) return false;
    seen.add(t.transaction_id); // also drops duplicates inside the same batch
    return true;
  });
  if (fresh.length === 0) return { imported: 0, categorized: 0 };

  const uncategorizedId = await getOrCreateUncategorizedId(userId);

  const userCategories = await db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(eq(categories.userId, userId));
  const categoryByName = new Map(userCategories.map((c) => [c.name.toLowerCase(), c.id]));

  const rules = await db
    .select({ key: merchantRules.merchantKey, categoryId: merchantRules.categoryId })
    .from(merchantRules)
    .where(eq(merchantRules.userId, userId));
  const ruleByKey = new Map(rules.map((r) => [r.key, r.categoryId]));

  let categorized = 0;
  const rows = fresh.map((t) => {
    const label = t.merchant_name || t.description;
    const isCredit = t.transaction_type === "CREDIT";
    const isTransfer = looksLikeTransfer(label);

    let categoryId: number | null = null;
    if (!isTransfer) {
      const key = merchantKey(label);
      const suggested = suggestCategory({
        description: t.description,
        merchantName: t.merchant_name,
        classification: t.transaction_classification,
        direction: isCredit ? "income" : "expense",
      });
      categoryId =
        (key ? ruleByKey.get(key) : undefined) ??
        (suggested ? categoryByName.get(suggested.toLowerCase()) : undefined) ??
        null;
      if (categoryId !== null) categorized++;
      else categoryId = uncategorizedId;
    }

    return {
      userId,
      accountId,
      description: label,
      amount: String(Math.abs(t.amount)),
      type: (isTransfer ? "transfer" : isCredit ? "income" : "expense") as
        | "transfer"
        | "income"
        | "expense",
      categoryId,
      date: new Date(t.timestamp),
      externalId: t.transaction_id,
    };
  });

  for (const part of chunks(rows, CHUNK)) {
    await db.insert(transactions).values(part);
  }
  return { imported: rows.length, categorized };
}

/**
 * Remembers "this merchant belongs in this category" and applies it to the
 * user's other still-uncategorized transactions from the same merchant.
 * Returns how many other transactions were re-filed. Pass the executor of an
 * open DB transaction so it commits together with the edit that triggered it.
 */
export async function rememberMerchantCategory(
  ex: Executor,
  params: { userId: number; label: string; categoryId: number; expectedDisplayKey?: string; /** Only re-file transactions of this type (default: income and expense). */ type?: "income" | "expense" }
): Promise<number> {
  const { userId, label, categoryId, type } = params;
  const key = merchantKey(label);
  if (!key) return 0;

  const uncategorized = await findUncategorizedIds(userId, ex);
  const eligible = and(
    eq(transactions.userId, userId),
    or(inArray(transactions.categoryId, uncategorized.map(c => c.id)), isNull(transactions.categoryId)),
    inArray(transactions.type, type ? [type] : ["income", "expense"])
  );
  const candidates = await ex
    .select({ id: transactions.id, description: transactions.description })
    .from(transactions)
    .where(eligible);

  const matching = candidates.filter((c) => merchantKey(c.description) === key);
  if (params.expectedDisplayKey !== undefined) {
    for (const candidate of candidates) {
      const sameStoredMerchant = merchantKey(candidate.description) === key;
      const sameDisplayedMerchant = displayedMerchantKey(candidate.description) === params.expectedDisplayKey;
      if (sameStoredMerchant !== sameDisplayedMerchant) throw new AmbiguousMerchantError();
    }
  }

  const ids = matching.map((c) => c.id).sort((a, b) => a - b);
  let updated = 0;
  for (const part of chunks(ids, 500)) {
    const result = await ex.update(transactions)
      .set({ categoryId })
      .where(and(eligible, inArray(transactions.id, part)));
    updated += result.rowCount ?? 0;
  }
  // Manual edits also teach a rule when there are no other matching expenses.
  // A stale assistant confirmation must leave the winning rule in place.
  if (params.expectedDisplayKey !== undefined && updated === 0) return 0;

  await ex
    .insert(merchantRules)
    .values({ userId, merchantKey: key, categoryId })
    .onConflictDoUpdate({
      target: [merchantRules.userId, merchantRules.merchantKey],
      set: { categoryId },
    });

  return updated;
}
