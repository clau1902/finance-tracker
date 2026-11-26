import { NextResponse } from "next/server";
import { applyRateLimit, requireAuth } from "@/lib/api";
import { getBudgetsWithSpent, getUnbudgetedSpend } from "@/lib/budget-spend";
import { computeSafeToSpend } from "@/lib/safe-to-spend";
import { getRecurringPayments } from "@/lib/recurring-data";
import { upcomingDates } from "@/lib/recurring";
import { getUserCurrency } from "@/lib/user-currency";
import { convertToBase, getExchangeRates } from "@/lib/fx";
import { safeError } from "@/lib/safe-error";

/** How much of this month's budgets is still free to spend, per day and for the next week. */
export async function GET() {
  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`safe-to-spend:${userId}`, 30);
  if (rl) return rl;

  try {
    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();

    const rows = await getBudgetsWithSpent(userId!, month, year);
    const unbudgetedSpent = await getUnbudgetedSpend(
      userId!,
      month,
      year,
      rows.map((b) => b.categoryId)
    );

    // Recurring bills still to come between today and the end of the month.
    const today = new Date(Date.UTC(year, now.getMonth(), now.getDate()));
    const monthEnd = new Date(Date.UTC(year, month, 0));
    const recurring = await getRecurringPayments(userId!, now);
    const currency = await getUserCurrency(userId!);
    const dueBills = recurring
      .filter((p) => p.type === "expense")
      .flatMap((p) => upcomingDates(p, today, monthEnd).map(() => p));
    // Bills in another currency are converted; one with no available rate is left out, not added at face value.
    const rates = dueBills.some((p) => p.currency !== currency) ? await getExchangeRates(currency) : {};
    const upcomingBills = dueBills.flatMap((p) => {
      const amount = convertToBase(p.amount, p.currency, currency, rates);
      return amount === null ? [] : [{ categoryId: p.categoryId, amount }];
    });

    const result = computeSafeToSpend({
      budgets: rows.map((b) => ({ categoryId: b.categoryId, limit: parseFloat(String(b.amount)), spent: b.spent })),
      unbudgetedSpent,
      upcomingBills,
      now,
    });
    return NextResponse.json({ month, year, currency, ...result });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to load safe to spend" }, { status: 500 });
  }
}
