import { NextRequest, NextResponse } from "next/server";
import { parseId } from "@/lib/params";
import { db } from "@/lib/db";
import { savingsGoals } from "@/lib/schema";
import { and, eq } from "drizzle-orm";
import { applyRateLimit, requireAuth, validateOrigin } from "@/lib/api";
import { goalPatchSchema } from "@/lib/validate";
import { getGoals, localToday } from "@/lib/goals-data";
import { safeError } from "@/lib/safe-error";

type Ctx = { params: Promise<{ id: string }> };

/** Changes a goal's name, target or deadline. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`goals-patch:${userId}`, 30);
  if (rl) return rl;

  const id = parseId((await params).id);
  if (id === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  try {
    const body = await req.json().catch(() => null);
    const result = goalPatchSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: "Invalid input", details: result.error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    const { name, targetAmount, deadline } = result.data;

    if (deadline && deadline < localToday()) {
      return NextResponse.json({ error: "The deadline can't be in the past" }, { status: 400 });
    }

    const changes: Partial<typeof savingsGoals.$inferInsert> = {};
    if (name !== undefined) changes.name = name;
    if (targetAmount !== undefined) changes.targetAmount = String(targetAmount);
    if (deadline !== undefined) changes.deadline = deadline;

    const [updated] = await db
      .update(savingsGoals)
      .set(changes)
      .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, userId!)))
      .returning();
    if (!updated) {
      return NextResponse.json({ error: "Goal not found" }, { status: 404 });
    }

    const [goal] = await getGoals(userId!, id);
    return NextResponse.json(goal);
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to update goal" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`goals-delete:${userId}`, 30);
  if (rl) return rl;

  const id = parseId((await params).id);
  if (id === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  try {
    const deleted = await db
      .delete(savingsGoals)
      .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, userId!)))
      .returning();
    if (deleted.length === 0) {
      return NextResponse.json({ error: "Goal not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to delete goal" }, { status: 500 });
  }
}
