import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { categories } from "@/lib/schema";
import { applyRateLimit, requireAuth, validateOrigin } from "@/lib/api";
import { categorizeMerchantSchema } from "@/lib/validate";
import { AmbiguousMerchantError, displayedMerchantKey } from "@/lib/chat-merchant";
import { rememberMerchantCategory } from "@/lib/bank-import";
import { categoryFitsType, categoryMismatchMessage, UNCATEGORIZED_NAME } from "@/lib/transaction-rules";
import { safeError } from "@/lib/safe-error";

/**
 * Files one merchant's uncategorized expenses under a category and remembers the
 * choice for future bank imports: what changing a category in the transactions
 * list does, for all of a merchant's transactions at once.
 */
export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`categorize:${userId}`, 30);
  if (rl) return rl;

  try {
    const parsed = categorizeMerchantSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid input", details: parsed.error.flatten().fieldErrors }, { status: 400 });
    }
    const { merchant, categoryId } = parsed.data;

    const outcome = await db.transaction(async (tx) => {
      const [category] = await tx
        .select({ id: categories.id, name: categories.name, type: categories.type })
        .from(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.userId, userId!)));
      if (!category) return { status: 404, message: "Category not found" } as const;
      if (category.name.toLowerCase() === UNCATEGORIZED_NAME) {
        return { status: 400, message: "Choose a real category" } as const;
      }
      if (!categoryFitsType(category, "expense")) {
        return { status: 400, message: categoryMismatchMessage(category, "expense") } as const;
      }
      const updated = await rememberMerchantCategory(tx, { userId: userId!, label: merchant, categoryId, type: "expense", expectedDisplayKey: displayedMerchantKey(merchant) });
      if (updated === 0) return { status: 409, message: "There are no matching uncategorized expenses left to file." } as const;
      return { updated } as const;
    });

    if ("status" in outcome) return NextResponse.json({ error: outcome.message }, { status: outcome.status });
    return NextResponse.json({ updated: outcome.updated });
  } catch (err) {
    if (err instanceof AmbiguousMerchantError) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to categorize" }, { status: 500 });
  }
}
