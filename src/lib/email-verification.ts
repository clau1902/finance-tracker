import { createHash, randomBytes } from "crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { emailVerificationTokens, users } from "@/lib/schema";
import { sendVerificationEmail } from "@/lib/email";

/** How long a confirmation link works. */
export const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Whether people must confirm their email address before they can sign in.
 * Off unless REQUIRE_EMAIL_VERIFICATION=true, because it only works once real
 * email sending is set up (see the README).
 */
export function isEmailVerificationRequired(): boolean {
  return process.env.REQUIRE_EMAIL_VERIFICATION === "true";
}

/** Tokens are stored hashed: a copy of the database must not hold usable links. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Makes a new confirmation link token for a user and stores its hash. Older links stop working. */
export async function createVerificationToken(userId: number, now: Date = new Date()): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await db.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, userId));
  await db.insert(emailVerificationTokens).values({
    userId,
    tokenHash: hashToken(token),
    expiresAt: new Date(now.getTime() + VERIFICATION_TTL_MS),
  });
  return token;
}

/** Emails the user a fresh confirmation link. Throws if the email cannot be sent. */
export async function sendVerification(userId: number, email: string): Promise<void> {
  const token = await createVerificationToken(userId);
  const baseUrl = process.env.AUTH_URL ?? "http://localhost:3000";
  await sendVerificationEmail(email, `${baseUrl}/auth/verify-email?token=${token}`);
}

/**
 * Confirms the address that a link token belongs to. Returns false for a token
 * that is unknown, already used or expired. A used token is deleted, along with
 * any other pending ones for that user.
 */
export async function confirmEmail(token: string, now: Date = new Date()): Promise<boolean> {
  const [row] = await db
    .select({ id: emailVerificationTokens.id, userId: emailVerificationTokens.userId })
    .from(emailVerificationTokens)
    .where(and(eq(emailVerificationTokens.tokenHash, hashToken(token)), gt(emailVerificationTokens.expiresAt, now)))
    .limit(1);
  if (!row) return false;

  await db.update(users).set({ emailVerifiedAt: now }).where(and(eq(users.id, row.userId), isNull(users.emailVerifiedAt)));
  await db.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, row.userId));
  return true;
}
