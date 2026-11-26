import { NextResponse } from "next/server";
import { applyRateLimit, requireAuth } from "@/lib/api";
import { getBudgetsWithSpent } from "@/lib/budget-spend";
import { getUserCurrency } from "@/lib/user-currency";
import { computePace, LEVEL_RANK, type BudgetLevel } from "@/lib/budget-pace";
import { safeError } from "@/lib/safe-error";

export interface BudgetAlert {
  budgetId: number;
  category: string;
  limit: number;
  spent: number;
  pct: number;
  level: Exclude<BudgetLevel, "ok">;
  /** Straight-line month-end projection, when there is enough of the month to tell. */
  projected: number | null;
}

/** Current-month budgets that are over, near their limit, or on pace to exceed it. Most urgent first. */
export async function GET() {
  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`budget-alerts:${userId}`, 30);
  if (rl) return rl;

  try {
    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();
    const rows = await getBudgetsWithSpent(userId!, month, year);
    const currency = await getUserCurrency(userId!);

    const alerts: BudgetAlert[] = [];
    for (const b of rows) {
      const limit = parseFloat(String(b.amount));
      const pace = computePace({ limit, spent: b.spent, month, year, now });
      if (pace.level === "ok") continue;
      alerts.push({
        budgetId: b.id,
        category: b.category?.name ?? "Unknown",
        limit,
        spent: b.spent,
        pct: Math.round(pace.pct),
        level: pace.level,
        projected: pace.projected,
      });
    }
    alerts.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || b.pct - a.pct);

    return NextResponse.json({ month, year, currency, alerts });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to load budget alerts" }, { status: 500 });
  }
}
