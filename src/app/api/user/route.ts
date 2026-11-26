import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/schema";
import { applyRateLimit, requireAuth, validateOrigin } from "@/lib/api";
import { deleteAccountSchema } from "@/lib/validate";
import { revokeUserBankAccess } from "@/lib/bank-revoke";
import { safeError } from "@/lib/safe-error";

/**
 * Deletes the signed-in user and everything that belongs to them (accounts,
 * transactions, budgets, categories, goals, merchant rules, reset tokens: all
 * of it cascades from the user row). Needs the password again. Bank
 * connections are cancelled at TrueLayer first, on a best-effort basis.
 */
export async function DELETE(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  // Also limits password guessing through this route.
  const rl = applyRateLimit(`user-delete:${userId}`, 5);
  if (rl) return rl;

  try {
    const parsed = deleteAccountSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Enter your password to confirm" }, { status: 400 });
    }

    const [user] = await db.select({ password: users.password }).from(users).where(eq(users.id, userId!));
    if (!user) return NextResponse.json({ error: "Account not found" }, { status: 404 });

    if (!(await bcrypt.compare(parsed.data.password, user.password))) {
      return NextResponse.json({ error: "Incorrect password" }, { status: 403 });
    }

    const bank = await revokeUserBankAccess(userId!);
    await db.delete(users).where(eq(users.id, userId!));

    return NextResponse.json({ success: true, bankConnectionsCancelled: bank.revoked, bankConnectionsNotCancelled: bank.failed });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to delete account" }, { status: 500 });
  }
}
