import { and, eq, gte, inArray, isNull, lt, not, or, sum } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, budgets, transactions } from "@/lib/schema";
import { monthStartUTC } from "@/lib/dates";
import { convertToBase, getExchangeRates } from "@/lib/fx";
import { getUserCurrency } from "@/lib/user-currency";

interface SpendRow {
  categoryId: number | null;
  currency: string;
  total: string | null;
}

/**
 * Adds spending rows up in `main` currency. Rows already in `main` are used
 * as stored; other currencies are converted at today's rate (rates are only
 * fetched when such a row exists). A currency with no available rate is left
 * out and reported in `unconverted`, rather than being added at face value.
 */
async function toMainCurrency(rows: SpendRow[], main: string) {
  const foreign = rows.some((r) => r.currency !== main);
  const rates = foreign ? await getExchangeRates(main) : {};
  const byCategory = new Map<number | null, number>();
  const unconverted = new Set<string>();

  for (const r of rows) {
    const amount = parseFloat(String(r.total ?? 0));
    const converted = convertToBase(amount, r.currency, main, rates);
    if (converted === null) {
      unconverted.add(r.currency);
      continue;
    }
    byCategory.set(r.categoryId, (byCategory.get(r.categoryId) ?? 0) + converted);
  }
  return { byCategory, unconverted: [...unconverted] };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The user's budgets for a month, each with how much has been spent in its
 * category that month, in the user's main currency. One grouped query for all
 * spending, not one per budget. Spending in accounts of another currency is
 * converted (see toMainCurrency).
 */
export async function getBudgetsWithSpent(userId: number, month: number, year: number) {
  const rows = await db.query.budgets.findMany({
    where: and(eq(budgets.userId, userId), eq(budgets.month, month), eq(budgets.year, year)),
    with: { category: true },
  });
  if (rows.length === 0) return [];

  const main = await getUserCurrency(userId);
  const start = monthStartUTC(year, month - 1);
  const nextStart = monthStartUTC(year, month); // exclusive, so nothing falls in a gap at month end

  const totals = await db
    .select({ categoryId: transactions.categoryId, currency: accounts.currency, total: sum(transactions.amount) })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, "expense"),
        gte(transactions.date, start),
        lt(transactions.date, nextStart),
        inArray(transactions.categoryId, rows.map((b) => b.categoryId))
      )
    )
    .groupBy(transactions.categoryId, accounts.currency);

  const { byCategory } = await toMainCurrency(totals, main);
  return rows.map((b) => ({ ...b, spent: round2(byCategory.get(b.categoryId) ?? 0) }));
}

/**
 * Expense spending in a month that no budget covers (categories without a
 * budget, plus uncategorized transactions), in the user's main currency.
 * `budgetedCategoryIds` are the categories that do have a budget that month.
 */
export async function getUnbudgetedSpend(
  userId: number,
  month: number,
  year: number,
  budgetedCategoryIds: number[]
): Promise<number> {
  // `NOT IN` is NULL (not true) for rows with no category, so uncategorized rows need their own branch.
  const notCovered =
    budgetedCategoryIds.length > 0
      ? or(isNull(transactions.categoryId), not(inArray(transactions.categoryId, budgetedCategoryIds)))
      : undefined;
  const main = await getUserCurrency(userId);
  const totals = await db
    .select({ categoryId: transactions.categoryId, currency: accounts.currency, total: sum(transactions.amount) })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, "expense"),
        gte(transactions.date, monthStartUTC(year, month - 1)),
        lt(transactions.date, monthStartUTC(year, month)),
        notCovered
      )
    )
    .groupBy(transactions.categoryId, accounts.currency);

  const { byCategory } = await toMainCurrency(totals, main);
  let total = 0;
  for (const v of byCategory.values()) total += v;
  return round2(total);
}
