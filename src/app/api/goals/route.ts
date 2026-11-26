import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { accounts, savingsGoals } from "@/lib/schema";
import { and, eq } from "drizzle-orm";
import { applyRateLimit, requireAuth, validateOrigin } from "@/lib/api";
import { goalSchema } from "@/lib/validate";
import { getGoals, localToday } from "@/lib/goals-data";
import { safeError } from "@/lib/safe-error";

/** The user's savings goals with their progress. */
export async function GET() {
  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`goals:${userId}`, 60);
  if (rl) return rl;

  try {
    return NextResponse.json({ goals: await getGoals(userId!) });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to load goals" }, { status: 500 });
  }
}

/** Creates a goal that follows one of the user's accounts. */
export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`goals-create:${userId}`, 30);
  if (rl) return rl;

  try {
    const body = await req.json().catch(() => null);
    const result = goalSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: "Invalid input", details: result.error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    const { name, accountId, targetAmount, deadline, countExisting } = result.data;

    if (deadline && deadline < localToday()) {
      return NextResponse.json({ error: "The deadline can't be in the past" }, { status: 400 });
    }

    const [account] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId!)));
    if (!account) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }
    if (account.type === "credit") {
      return NextResponse.json({ error: "Choose a checking, savings or investment account" }, { status: 400 });
    }

    const [created] = await db
      .insert(savingsGoals)
      .values({
        userId: userId!,
        accountId,
        name,
        targetAmount: String(targetAmount),
        startingBalance: countExisting ? "0" : account.balance,
        deadline: deadline ?? null,
      })
      .returning();

    const [goal] = await getGoals(userId!, created.id);
    return NextResponse.json(goal, { status: 201 });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to create goal" }, { status: 500 });
  }
}
