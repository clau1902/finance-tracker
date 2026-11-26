import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { users, passwordResetTokens } from "@/lib/schema";
import { eq, and, gt, sql } from "drizzle-orm";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { applyRateLimit, validateOrigin } from "@/lib/api";
import { hashToken } from "@/lib/token-hash";
import { safeError } from "@/lib/safe-error";

const schema = z.object({
  token: z.string().min(1).max(200),
  password: z
    .string()
    .min(12, "Password must be at least 12 characters")
    .max(100)
    .regex(/[A-Za-z]/, "Password must include a letter")
    .regex(/[0-9]/, "Password must include a number"),
});

const INVALID = { error: "This reset link is invalid or has expired." };

export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const ip = req.headers.get("x-forwarded-for") ?? "unknown";
  const rl = applyRateLimit(`reset-password:${ip}`, 10);
  if (rl) return rl;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Invalid input";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const { token, password } = parsed.data;

  try {
    const changed = await db.transaction(async (tx) => {
      // Deleting the token and reading it is one step, so a link can only ever be used once,
      // even by two requests arriving together. A later failure puts it back.
      const [used] = await tx
        .delete(passwordResetTokens)
        .where(and(eq(passwordResetTokens.tokenHash, hashToken(token)), gt(passwordResetTokens.expiresAt, new Date())))
        .returning({ userId: passwordResetTokens.userId });
      if (!used) return false;

      const hashed = await bcrypt.hash(password, 12);
      await tx
        .update(users)
        // Receiving the reset email proves the address is theirs, so it also counts as confirmed.
        .set({ password: hashed, emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` })
        .where(eq(users.id, used.userId));
      await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, used.userId));
      return true;
    });

    if (!changed) return NextResponse.json(INVALID, { status: 400 });
    return NextResponse.json({ message: "Password updated successfully." });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
