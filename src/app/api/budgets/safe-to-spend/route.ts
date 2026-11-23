import { NextResponse } from "next/server";
import { applyRateLimit, requireAuth } from "@/lib/api";
import { getBudgetsWithSpent, getUnbudgetedSpend } from "@/lib/budget-spend";
import { computeSafeToSpend } from "@/lib/safe-to-spend";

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

    const result = computeSafeToSpend({
      budgets: rows.map((b) => ({ limit: parseFloat(String(b.amount)), spent: b.spent })),
      unbudgetedSpent,
      now,
    });
    return NextResponse.json({ month, year, ...result });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Failed to load safe to spend" }, { status: 500 });
  }
}
