import { NextRequest, NextResponse } from "next/server";
import { parseId } from "@/lib/params";
import { db } from "@/lib/db";
import { budgets } from "@/lib/schema";
import { eq, and } from "drizzle-orm";
import { requireAuth, applyRateLimit, validateOrigin } from "@/lib/api";
import { budgetPatchSchema } from "@/lib/validate";
import { safeError } from "@/lib/safe-error";

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`budgets-delete:${userId}`, 30);
  if (rl) return rl;

  const { id: idStr } = await params;
  const id = parseId(idStr);
  if (id === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  try {
    const deleted = await db
      .delete(budgets)
      .where(and(eq(budgets.id, id), eq(budgets.userId, userId!)))
      .returning();

    if (deleted.length === 0) {
      return NextResponse.json({ error: "Budget not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to delete budget" }, { status: 500 });
  }
}

/** Changes a budget's monthly limit. */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`budgets-patch:${userId}`, 30);
  if (rl) return rl;

  const { id: idStr } = await params;
  const id = parseId(idStr);
  if (id === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  try {
    const body = await req.json().catch(() => null);
    const result = budgetPatchSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: "Invalid input", details: result.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const [updated] = await db
      .update(budgets)
      .set({ amount: String(result.data.amount) })
      .where(and(eq(budgets.id, id), eq(budgets.userId, userId!)))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Budget not found" }, { status: 404 });
    }
    return NextResponse.json(updated);
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to update budget" }, { status: 500 });
  }
}
