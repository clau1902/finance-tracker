import { NextRequest, NextResponse } from "next/server";
import { parseId } from "@/lib/params";
import { db } from "@/lib/db";
import { budgets, categories, transactions } from "@/lib/schema";
import { eq, and } from "drizzle-orm";
import { requireAuth, validateOrigin } from "@/lib/api";
import { categoryPatchSchema } from "@/lib/validate";
import { safeError } from "@/lib/safe-error";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  try {
    const { id } = await params;
    const catId = parseId(id);
    if (catId === null) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

    const [existing] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.id, catId), eq(categories.userId, userId!)));
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const body = await req.json();
    const result = categoryPatchSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: "Invalid input", details: result.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const [updated] = await db
      .update(categories)
      .set({
        name: result.data.name ?? existing.name,
        type: result.data.type ?? existing.type,
        color: result.data.color ?? existing.color,
        icon: result.data.icon ?? existing.icon,
      })
      .where(eq(categories.id, catId))
      .returning();

    return NextResponse.json(updated);
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to update category" }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  try {
    const { id } = await params;
    const catId = parseId(id);
    if (catId === null) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

    // All-or-nothing: a failure part-way must not leave transactions uncategorized
    // while the category (and its budgets) still exist.
    const removedBudgets = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, catId), eq(categories.userId, userId!)));
      if (!existing) return null;

      // A budget for a category that no longer exists means nothing, and its
      // foreign key would otherwise block the delete with a 500.
      const gone = await tx
        .delete(budgets)
        .where(and(eq(budgets.userId, userId!), eq(budgets.categoryId, catId)))
        .returning({ id: budgets.id });

      await tx
        .update(transactions)
        .set({ categoryId: null })
        .where(and(eq(transactions.userId, userId!), eq(transactions.categoryId, catId)));

      // Remembered merchant rules for this category are removed by ON DELETE CASCADE.
      await tx.delete(categories).where(eq(categories.id, catId));
      return gone.length;
    });
    if (removedBudgets === null) return NextResponse.json({ error: "Not found" }, { status: 404 });

    return NextResponse.json({ success: true, budgetsRemoved: removedBudgets });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to delete category" }, { status: 500 });
  }
}
