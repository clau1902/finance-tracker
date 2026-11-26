import { NextResponse } from "next/server";
import { applyRateLimit, requireAuth } from "@/lib/api";
import { getRecurringPayments } from "@/lib/recurring-data";
import { monthlyAmount } from "@/lib/recurring";
import { safeError } from "@/lib/safe-error";

/** Recurring payments (bills, subscriptions, salary) found in the user's transaction history. */
export async function GET() {
  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`recurring:${userId}`, 30);
  if (rl) return rl;

  try {
    const items = await getRecurringPayments(userId!);

    // Monthly totals per currency; amounts in different currencies are never added together.
    const monthlyExpenses: Record<string, number> = {};
    const monthlyIncome: Record<string, number> = {};
    for (const p of items) {
      const target = p.type === "expense" ? monthlyExpenses : monthlyIncome;
      target[p.currency] = Math.round(((target[p.currency] ?? 0) + monthlyAmount(p)) * 100) / 100;
    }

    return NextResponse.json({ items, monthlyExpenses, monthlyIncome });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to load recurring payments" }, { status: 500 });
  }
}
