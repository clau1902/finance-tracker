import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { users, passwordResetTokens } from "@/lib/schema";
import { asc, eq, sql } from "drizzle-orm";
import { sendPasswordResetEmail } from "@/lib/email";
import { applyRateLimit, validateOrigin } from "@/lib/api";
import { checkRateLimit } from "@/lib/rate-limit";
import { hashToken } from "@/lib/token-hash";
import { purgeExpiredTokens } from "@/lib/token-cleanup";
import { z } from "zod";
import crypto from "crypto";
import { safeError } from "@/lib/safe-error";

const schema = z.object({ email: z.string().trim().toLowerCase().email() });

const GENERIC = { message: "If an account exists with that email, a reset link has been sent." };

export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const ip = req.headers.get("x-forwarded-for") ?? "unknown";
  const rl = applyRateLimit(`forgot-password:${ip}`, 5);
  if (rl) return rl;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid email" }, { status: 400 });
  }

  const { email } = parsed.data;

  // Nobody gets more than 3 reset emails per 10 minutes. The answer stays the same either way,
  // and is the same whether or not the address has an account.
  if (!checkRateLimit(`forgot-password-email:${email}`, 3, 10 * 60_000).allowed) {
    return NextResponse.json(GENERIC);
  }

  try {
    await purgeExpiredTokens();

    const [user] = await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .orderBy(asc(users.id))
      .limit(1);

    if (user) {
      const token = crypto.randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

      // A new link replaces any earlier one.
      await db.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, user.id));

      await db.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt,
      });

      const baseUrl = process.env.AUTH_URL ?? "http://localhost:3000";
      const resetUrl = `${baseUrl}/auth/reset-password?token=${token}`;

      try {
        await sendPasswordResetEmail(user.email, resetUrl);
      } catch (err) {
        console.error("Failed to send password reset email:", safeError(err));
        // Don't expose email errors to the client
      }
    }
  } catch (err) {
    // Caught here so the framework does not log the error with the values of the failed query.
    console.error(safeError(err));
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }

  return NextResponse.json(GENERIC);
}
