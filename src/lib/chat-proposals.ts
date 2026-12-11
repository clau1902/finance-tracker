/**
 * Changes the AI assistant may suggest. It never makes them: it hands the user a
 * proposal, the app shows it as a card with what exactly would change, and only the
 * user's Confirm button applies it, through the same checked routes the rest of the
 * app uses. Everything the card shows is worked out here from the user's own data,
 * not taken from the model's words.
 */
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { accounts, budgets, categories, transactions } from "@/lib/schema";
import { matchesChatName } from "@/lib/chat-label";
import { cleanToolOutput } from "@/lib/chat-guard";
import { AmbiguousMerchantError, displayedMerchantKey } from "@/lib/chat-merchant";
import { merchantKey } from "@/lib/categorize";
import { computeGoalProgress, isCalendarDay } from "@/lib/goals";
import { localToday } from "@/lib/goals-data";
import { displayName } from "@/lib/recurring";
import { UNCATEGORIZED_NAME } from "@/lib/transaction-rules";
import { getUserCurrency } from "@/lib/user-currency";

const money = z.number().positive().max(999_999_999);

export const changeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("categorize"),
    merchant: z.string().trim().min(1).max(100).describe("The merchant as it appears in the transactions, e.g. MERCADONA"),
    category: z.string().trim().min(1).max(100).describe("Name of one of the user's expense categories"),
  }),
  z.object({
    kind: z.literal("budget"),
    category: z.string().trim().min(1).max(100).describe("Name of one of the user's expense categories"),
    monthlyLimit: money,
  }),
  z.object({
    kind: z.literal("goal"),
    name: z.string().trim().min(1).max(100),
    account: z.string().trim().min(1).max(100).describe("Name of the checking, savings or investment account the goal follows"),
    targetAmount: money,
    deadline: z.string().max(40).optional().describe("Day to reach it by, YYYY-MM-DD"),
  }),
]);
export type Change = z.infer<typeof changeSchema>;

export type Proposal =
  | {
      kind: "categorize";
      /** A real description from the merchant, used to find the merchant again when confirmed. */
      label: string;
      merchant: string;
      categoryId: number;
      categoryName: string;
      transactionCount: number;
    }
  | { kind: "budget"; categoryId: number; categoryName: string; amount: number; month: number; year: number; currency: string }
  | {
      kind: "goal";
      name: string;
      accountId: number;
      accountName: string;
      currency: string;
      targetAmount: number;
      deadline: string | null;
      /** What to put aside each month to get there in time; null without a deadline. */
      monthlyNeeded: number | null;
    };

export interface Known {
  categories: { id: number; name: string; type: string }[];
  /** The user's uncategorized expenses (just their descriptions). */
  uncategorized: { description: string }[];
  /** Categories that already have a budget this month. */
  budgetedCategoryIds: number[];
  accounts: { id: number; name: string; type: string; currency: string; balance: number }[];
  mainCurrency: string;
  month: number;
  year: number;
  today: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Checks each change against what the user really has. Anything wrong is reported, not guessed at. */
export function resolveChanges(changes: Change[], known: Known): { proposals: Proposal[]; problems: string[] } {
  const proposals: Proposal[] = [];
  const problems: string[] = [];
  const expenseNames = known.categories.filter((c) => c.type === "expense" && !same(c.name, UNCATEGORIZED_NAME)).map((c) => c.name);

  const findCategory = (name: string) => {
    const matches = known.categories.filter((c) => matchesChatName(c.name, name));
    if (matches.length > 1) {
      problems.push("Several categories share that display name. Choose the category in the app.");
      return null;
    }
    const found = matches[0];
    if (!found || same(found.name, UNCATEGORIZED_NAME)) {
      problems.push(`There is no category called "${name}". The expense categories are: ${expenseNames.join(", ") || "none yet"}.`);
      return null;
    }
    if (found.type !== "expense") {
      problems.push(`"${found.name}" is an income category; only expense categories can be used here.`);
      return null;
    }
    return found;
  };

  for (const change of changes) {
    if (change.kind === "categorize") {
      const category = findCategory(change.category);
      if (!category) continue;
      const wanted = merchantKey(change.merchant);
      // A merchant is told apart by the first two words of its description, so "MERCADONA" alone
      // can mean "MERCADONA VALENCIA": accept it when only one merchant starts that way.
      const merchants = known.uncategorized.map(({ description }) => ({
        description,
        key: merchantKey(description),
        visible: displayedMerchantKey(description),
        summary: merchantKey(String(cleanToolOutput(displayName(description), "merchant"))),
      }));
      const exact = merchants.some((m) => m.visible === wanted || m.summary === wanted);
      const matching = merchants.filter((m) => wanted && [m.visible, m.summary].some(key => exact ? key === wanted : key.startsWith(`${wanted} `)));
      const candidates = new Set(matching.map((m) => m.key));
      if (candidates.size > 1) {
        const labels = [...new Set(matching.map((m) => m.visible))];
        problems.push(`"${change.merchant}" matches more than one merchant (${labels.join(", ")}). Choose the transactions in the app.`);
        continue;
      }
      const matches = merchants.filter((m) => m.key && candidates.has(m.key));
      if (matches.length !== matching.length || new Set(matches.map((m) => m.visible)).size > 1) {
        problems.push(new AmbiguousMerchantError().message);
        continue;
      }
      if (matches.length === 0) {
        problems.push(`There are no uncategorized expenses for "${change.merchant}".`);
        continue;
      }
      proposals.push({
        kind: "categorize",
        label: matches[0].description,
        merchant: displayName(matches[0].description),
        categoryId: category.id,
        categoryName: category.name,
        transactionCount: matches.length,
      });
    } else if (change.kind === "budget") {
      const category = findCategory(change.category);
      if (!category) continue;
      if (known.budgetedCategoryIds.includes(category.id)) {
        problems.push(`"${category.name}" already has a budget this month. It can be changed on the Budgets page.`);
        continue;
      }
      proposals.push({
        kind: "budget",
        categoryId: category.id,
        categoryName: category.name,
        amount: round2(change.monthlyLimit),
        month: known.month,
        year: known.year,
        currency: known.mainCurrency,
      });
    } else {
      const matches = known.accounts.filter((a) => a.type !== "credit" && matchesChatName(a.name, change.account));
      if (matches.length > 1) {
        problems.push("Several accounts share that display name. Choose the account on the Goals page.");
        continue;
      }
      const account = matches[0];
      if (!account || account.type === "credit") {
        const usable = known.accounts.filter((a) => a.type !== "credit").map((a) => a.name);
        problems.push(`There is no checking, savings or investment account called "${change.account}". Accounts: ${usable.join(", ") || "none"}.`);
        continue;
      }
      if (change.deadline !== undefined && (!isCalendarDay(change.deadline) || change.deadline < known.today)) {
        problems.push(`The deadline for "${change.name}" must be a real date from today onwards (YYYY-MM-DD).`);
        continue;
      }
      const deadline = change.deadline ?? null;
      // A new goal counts only what is saved from now on, like the Goals page does by default.
      const progress = computeGoalProgress(
        { targetAmount: change.targetAmount, startingBalance: account.balance, createdOn: known.today, deadline },
        account.balance,
        known.today
      );
      proposals.push({
        kind: "goal",
        name: change.name,
        accountId: account.id,
        accountName: account.name,
        currency: account.currency,
        targetAmount: round2(change.targetAmount),
        deadline,
        monthlyNeeded: progress.monthlyNeeded,
      });
    }
  }
  return { proposals, problems };
}

/** Loads what is needed to check the changes, always for this user only. */
export async function loadKnown(userId: number, now: Date): Promise<Known> {
  const month = now.getMonth() + 1;
  const year = now.getFullYear();
  const [categoryRows, uncategorized, budgetRows, accountRows, mainCurrency] = await Promise.all([
    db.select({ id: categories.id, name: categories.name, type: categories.type }).from(categories).where(eq(categories.userId, userId)),
    db
      .select({ description: transactions.description })
      .from(transactions)
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.type, "expense"),
          or(isNull(transactions.categoryId), sql`lower(${categories.name}) = ${UNCATEGORIZED_NAME}`)
        )
      ),
    db
      .select({ categoryId: budgets.categoryId })
      .from(budgets)
      .where(and(eq(budgets.userId, userId), eq(budgets.month, month), eq(budgets.year, year))),
    db
      .select({ id: accounts.id, name: accounts.name, type: accounts.type, currency: accounts.currency, balance: accounts.balance })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.retired, false))),
    getUserCurrency(userId),
  ]);
  return {
    categories: categoryRows,
    uncategorized,
    budgetedCategoryIds: budgetRows.map((b) => b.categoryId),
    accounts: accountRows.map((a) => ({ ...a, balance: parseFloat(String(a.balance)) })),
    mainCurrency,
    month,
    year,
    today: localToday(now),
  };
}

const MAX_CHANGES = 8;

export async function proposeChanges(userId: number, changes: Change[], now: Date = new Date()) {
  const { proposals, problems } = resolveChanges(changes.slice(0, MAX_CHANGES), await loadKnown(userId, now));
  return {
    proposals,
    problems,
    note:
      proposals.length > 0
        ? "NOTHING HAS CHANGED YET. The user sees a card with these proposals and must press Confirm. Say that you are suggesting them, never that they are done."
        : "Nothing can be proposed from these changes. Explain the problems to the user.",
  };
}
