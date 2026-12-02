import { asc, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, aiUsage, budgets, categories, merchantRules, savingsGoals, transactions, users } from "@/lib/schema";
import { publicAccountColumns } from "@/lib/account-columns";

type Row = Record<string, unknown>;

export interface ExportSource {
  user: Row;
  accounts: Row[];
  categories: Row[];
  transactions: Row[];
  budgets: Row[];
  goals: Row[];
  rules: Row[];
  aiUsage: Row[];
}

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));
const num = (v: unknown): number => Number(v);

/**
 * Shapes everything the app holds about a user into one portable object.
 * Every field is listed here on purpose: password hashes, bank tokens and other
 * internals are never copied, whatever the rows contain. Names are filled in
 * next to ids so the file can be read without the app.
 */
export function assembleExport(src: ExportSource, now: Date = new Date()) {
  const accountName = new Map(src.accounts.map((a) => [a.id, a.name as string]));
  const categoryName = new Map(src.categories.map((c) => [c.id, c.name as string]));

  return {
    format: "financetrack-export",
    version: 1,
    exportedAt: now.toISOString(),
    note: "Everything FinanceTrack holds about you, except your password and bank access tokens.",
    user: {
      name: src.user.name,
      email: src.user.email,
      mainCurrency: src.user.currency,
      createdAt: iso(src.user.createdAt),
    },
    accounts: src.accounts.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      balance: num(a.balance),
      currency: a.currency,
      retired: a.retired,
      bankConnected: a.externalAccountId != null,
      lastSyncedAt: iso(a.lastSyncedAt),
      createdAt: iso(a.createdAt),
    })),
    categories: src.categories.map((c) => ({ id: c.id, name: c.name, type: c.type, color: c.color, icon: c.icon })),
    transactions: src.transactions.map((t) => ({
      id: t.id,
      date: iso(t.date),
      description: t.description,
      amount: num(t.amount),
      type: t.type,
      account: accountName.get(t.accountId) ?? null,
      accountId: t.accountId,
      category: t.categoryId == null ? null : (categoryName.get(t.categoryId) ?? null),
      categoryId: t.categoryId ?? null,
      notes: t.notes ?? null,
      importedFromBank: t.externalId != null,
      createdAt: iso(t.createdAt),
    })),
    budgets: src.budgets.map((b) => ({
      id: b.id,
      category: categoryName.get(b.categoryId) ?? null,
      categoryId: b.categoryId,
      month: b.month,
      year: b.year,
      amount: num(b.amount),
    })),
    savingsGoals: src.goals.map((g) => ({
      id: g.id,
      name: g.name,
      account: accountName.get(g.accountId) ?? null,
      accountId: g.accountId,
      targetAmount: num(g.targetAmount),
      startingBalance: num(g.startingBalance),
      deadline: g.deadline ?? null,
      createdAt: iso(g.createdAt),
    })),
    merchantRules: src.rules.map((r) => ({
      merchant: r.merchantKey,
      category: categoryName.get(r.categoryId) ?? null,
    })),
    // How big each assistant question was (never what was asked or answered); kept for a limited time.
    aiAssistantUsage: src.aiUsage.map((u) => ({
      at: iso(u.createdAt),
      model: u.model,
      messages: u.messageCount,
      steps: u.steps,
      inputTokens: u.inputTokens,
      outputTokens: u.outputTokens,
      lookups: u.tools ? String(u.tools).split(",") : [],
    })),
  };
}

export async function getUserExport(userId: number, now: Date = new Date()) {
  const [user] = await db
    .select({ name: users.name, email: users.email, currency: users.currency, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) return null;

  const [accountRows, categoryRows, transactionRows, budgetRows, goalRows, ruleRows, usageRows] = await Promise.all([
    db.select(publicAccountColumns).from(accounts).where(eq(accounts.userId, userId)).orderBy(asc(accounts.id)),
    db.select().from(categories).where(eq(categories.userId, userId)).orderBy(asc(categories.id)),
    db.select().from(transactions).where(eq(transactions.userId, userId)).orderBy(desc(transactions.date), desc(transactions.id)),
    db.select().from(budgets).where(eq(budgets.userId, userId)).orderBy(desc(budgets.year), desc(budgets.month), asc(budgets.id)),
    db.select().from(savingsGoals).where(eq(savingsGoals.userId, userId)).orderBy(asc(savingsGoals.id)),
    db.select().from(merchantRules).where(eq(merchantRules.userId, userId)).orderBy(asc(merchantRules.merchantKey)),
    db.select().from(aiUsage).where(eq(aiUsage.userId, userId)).orderBy(desc(aiUsage.createdAt)),
  ]);

  return assembleExport(
    { user, accounts: accountRows, categories: categoryRows, transactions: transactionRows, budgets: budgetRows, goals: goalRows, rules: ruleRows, aiUsage: usageRows },
    now
  );
}
