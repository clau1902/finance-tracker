import { and, eq, gte, lt, sql, sum } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, categories, transactions } from "@/lib/schema";
import { monthStartUTC } from "@/lib/dates";
import { convertToBase, getExchangeRates } from "@/lib/fx";
import { getUserCurrency } from "@/lib/user-currency";
import { getBudgetsWithSpent } from "@/lib/budget-spend";
import { getRecurringPayments } from "@/lib/recurring-data";
import { monthlyAmount } from "@/lib/recurring";
import { getGoals } from "@/lib/goals-data";
import { computeInsights, type Cut, type Insights, type MonthlySpend } from "@/lib/spending-insights";

/** Months of history before the current one that the averages and trends use. */
const HISTORY_MONTHS = 3;

export async function getSpendingInsights(userId: number, now: Date = new Date(), cuts?: Cut[]): Promise<Insights & { currency: string }> {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1; // 1-12
  const currentMonth = `${year}-${String(month).padStart(2, "0")}`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  const currency = await getUserCurrency(userId);
  const monthKey = sql<string>`to_char(${transactions.date}, 'YYYY-MM')`;

  const [rows, budgetRows, recurring, goalRows] = await Promise.all([
    db
      .select({
        month: monthKey,
        categoryId: transactions.categoryId,
        category: categories.name,
        currency: accounts.currency,
        total: sum(transactions.amount),
      })
      .from(transactions)
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.type, "expense"),
          gte(transactions.date, monthStartUTC(year, month - 1 - HISTORY_MONTHS)),
          lt(transactions.date, monthStartUTC(year, month))
        )
      )
      .groupBy(monthKey, transactions.categoryId, categories.name, accounts.currency),
    getBudgetsWithSpent(userId, month, year),
    getRecurringPayments(userId, now),
    getGoals(userId),
  ]);

  const foreign = rows.some((r) => r.currency !== currency) || recurring.some((p) => p.currency !== currency);
  const rates = foreign ? await getExchangeRates(currency) : {};
  const unconverted = new Set<string>();
  const convert = (amount: number, from: string): number | null => {
    const value = convertToBase(amount, from, currency, rates);
    if (value === null) unconverted.add(from);
    return value;
  };

  // Rows are per currency; add them up into one amount per month and category.
  const merged = new Map<string, MonthlySpend>();
  for (const r of rows) {
    const value = convert(parseFloat(String(r.total ?? 0)), r.currency);
    if (value === null) continue;
    const category = r.category ?? "Uncategorized";
    const key = `${r.month}|${category}`;
    const existing = merged.get(key);
    if (existing) existing.amount += value;
    else merged.set(key, { month: r.month, categoryId: r.categoryId, category, amount: value });
  }

  const subscriptions = recurring
    .filter((p) => p.type === "expense")
    .flatMap((p) => {
      const monthly = convert(monthlyAmount(p), p.currency);
      return monthly === null ? [] : [{ name: p.name, monthly: Math.round(monthly * 100) / 100, category: p.categoryName, frequency: p.frequency }];
    });

  const insights = computeInsights({
    currentMonth,
    daysElapsed: now.getUTCDate(),
    daysInMonth,
    spend: [...merged.values()],
    budgets: budgetRows.map((b) => ({ categoryId: b.categoryId, category: b.category.name, limit: parseFloat(String(b.amount)), spent: b.spent })),
    recurring: subscriptions,
    goals: goalRows
      .filter((g) => g.status !== "done")
      .map((g) => ({ name: g.name, currency: g.currency, remaining: g.remaining, monthlyNeeded: g.monthlyNeeded, status: g.status, deadline: g.deadline })),
    unconverted: [...unconverted],
    cuts,
  });

  return { currency, ...insights };
}
