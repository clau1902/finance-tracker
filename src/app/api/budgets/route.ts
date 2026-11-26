import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { budgets, categories } from "@/lib/schema";
import { eq, and } from "drizzle-orm";
import { requireAuth, applyRateLimit, validateOrigin } from "@/lib/api";
import { budgetSchema } from "@/lib/validate";
import { getBudgetsWithSpent } from "@/lib/budget-spend";
import { safeError } from "@/lib/safe-error";

export async function GET(req: NextRequest) {
  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`budgets-get:${userId}`);
  if (rl) return rl;

  try {
    const { searchParams } = new URL(req.url);
    const month = parseInt(searchParams.get("month") || String(new Date().getMonth() + 1));
    const year = parseInt(searchParams.get("year") || String(new Date().getFullYear()));

    if (
      !Number.isInteger(month) || !Number.isInteger(year) ||
      month < 1 || month > 12 || year < 2000 || year > 2100
    ) {
      return NextResponse.json({ error: "Invalid month or year" }, { status: 400 });
    }

    const result = await getBudgetsWithSpent(userId!, month, year);

    return NextResponse.json(result);
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to fetch budgets" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`budgets-post:${userId}`, 20);
  if (rl) return rl;

  try {
    const body = await req.json();
    const result = budgetSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: "Invalid input", details: result.error.issues },
        { status: 400 }
      );
    }

    const { categoryId, amount, month, year } = result.data;

    // Verify the category belongs to this user
    const [category] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.id, categoryId), eq(categories.userId, userId!)));
    if (!category) {
      return NextResponse.json({ error: "Category not found" }, { status: 404 });
    }

    // The unique index (user, category, month, year) makes this race-safe:
    // a duplicate inserts nothing instead of raising an error.
    const [budget] = await db
      .insert(budgets)
      .values({ userId: userId!, categoryId, amount: String(amount), month, year })
      .onConflictDoNothing()
      .returning();

    if (!budget) {
      return NextResponse.json(
        { error: "A budget for this category and month already exists" },
        { status: 409 }
      );
    }

    return NextResponse.json(budget, { status: 201 });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to create budget" }, { status: 500 });
  }
}
