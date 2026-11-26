import { lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { emailVerificationTokens, passwordResetTokens } from "@/lib/schema";

/** Removes emailed links that can no longer be used, so they do not pile up in the database. */
export async function purgeExpiredTokens(now: Date = new Date()): Promise<void> {
  await db.delete(passwordResetTokens).where(lt(passwordResetTokens.expiresAt, now));
  await db.delete(emailVerificationTokens).where(lt(emailVerificationTokens.expiresAt, now));
}
