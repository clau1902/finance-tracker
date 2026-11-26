import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { budgets } from "@/lib/schema";
import { applyRateLimit, requireAuth, validateOrigin } from "@/lib/api";
import { copyBudgetsSchema } from "@/lib/validate";
import { previousPeriod } from "@/lib/budget-months";
import { safeError } from "@/lib/safe-error";

/**
 * Copies the previous month's budgets into the given month. Categories that
 * already have a budget in the target month are left untouched, so this never
 * overwrites anything and is safe to repeat.
 */
export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`budgets-copy:${userId}`, 10);
  if (rl) return rl;

  try {
    const body = await req.json().catch(() => null);
    const parsed = copyBudgetsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "A valid month and year are required" }, { status: 400 });
    }

    const target = parsed.data;
    const source = previousPeriod(target);

    const sourceRows = await db
      .select({ categoryId: budgets.categoryId, amount: budgets.amount })
      .from(budgets)
      .where(and(eq(budgets.userId, userId!), eq(budgets.month, source.month), eq(budgets.year, source.year)));

    if (sourceRows.length === 0) {
      return NextResponse.json({ copied: 0, skipped: 0, sourceCount: 0, source });
    }

    // The unique index (user, category, month, year) makes existing budgets a no-op.
    const inserted = await db
      .insert(budgets)
      .values(
        sourceRows.map((r) => ({
          userId: userId!,
          categoryId: r.categoryId,
          amount: r.amount,
          month: target.month,
          year: target.year,
        }))
      )
      .onConflictDoNothing()
      .returning({ id: budgets.id });

    return NextResponse.json({
      copied: inserted.length,
      skipped: sourceRows.length - inserted.length,
      sourceCount: sourceRows.length,
      source,
    });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to copy budgets" }, { status: 500 });
  }
}
