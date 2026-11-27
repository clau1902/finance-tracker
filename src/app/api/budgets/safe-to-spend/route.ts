import { NextResponse } from "next/server";
import { applyRateLimit, requireAuth } from "@/lib/api";
import { getSafeToSpend } from "@/lib/safe-to-spend-data";
import { safeError } from "@/lib/safe-error";

/** How much of this month's budgets is still free to spend, per day and for the next week. */
export async function GET() {
  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`safe-to-spend:${userId}`, 30);
  if (rl) return rl;

  try {
    return NextResponse.json(await getSafeToSpend(userId!));
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to load safe to spend" }, { status: 500 });
  }
}
