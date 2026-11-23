import { and, eq, gte, inArray, lt, sum } from "drizzle-orm";
import { db } from "@/lib/db";
import { budgets, transactions } from "@/lib/schema";
import { monthStartUTC } from "@/lib/dates";

/**
 * The user's budgets for a month, each with how much has been spent in its
 * category that month. One grouped query for all spending, not one per budget.
 * Note: amounts are summed as stored, without converting between currencies.
 */
export async function getBudgetsWithSpent(userId: number, month: number, year: number) {
  const rows = await db.query.budgets.findMany({
    where: and(eq(budgets.userId, userId), eq(budgets.month, month), eq(budgets.year, year)),
    with: { category: true },
  });
  if (rows.length === 0) return [];

  const start = monthStartUTC(year, month - 1);
  const nextStart = monthStartUTC(year, month); // exclusive, so nothing falls in a gap at month end

  const totals = await db
    .select({ categoryId: transactions.categoryId, total: sum(transactions.amount) })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, "expense"),
        gte(transactions.date, start),
        lt(transactions.date, nextStart),
        inArray(transactions.categoryId, rows.map((b) => b.categoryId))
      )
    )
    .groupBy(transactions.categoryId);

  const spentByCategory = new Map(totals.map((t) => [t.categoryId, parseFloat(String(t.total ?? 0))]));
  return rows.map((b) => ({ ...b, spent: spentByCategory.get(b.categoryId) ?? 0 }));
}
