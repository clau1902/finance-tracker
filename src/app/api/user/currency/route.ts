import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/schema";
import { applyRateLimit, requireAuth, validateOrigin } from "@/lib/api";
import { userCurrencySchema } from "@/lib/validate";
import { getUserCurrency } from "@/lib/user-currency";
import { safeError } from "@/lib/safe-error";

/** The user's main currency. */
export async function GET() {
  const { userId, error } = await requireAuth();
  if (error) return error;

  try {
    return NextResponse.json({ currency: await getUserCurrency(userId!) });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to load currency" }, { status: 500 });
  }
}

/**
 * Changes the main currency. Existing budgets keep their numbers and are
 * interpreted in the new currency from now on, so the response says so.
 */
export async function PATCH(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`user-currency:${userId}`, 10);
  if (rl) return rl;

  try {
    const result = userCurrencySchema.safeParse(await req.json().catch(() => null));
    if (!result.success) {
      return NextResponse.json({ error: "Unsupported currency" }, { status: 400 });
    }
    await db.update(users).set({ currency: result.data.currency }).where(eq(users.id, userId!));
    return NextResponse.json({ currency: result.data.currency });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to update currency" }, { status: 500 });
  }
}
