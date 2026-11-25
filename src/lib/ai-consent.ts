import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/schema";

/** The assistant exists only on installations that have an Anthropic key. */
export function isAiConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

/** Whether this user agreed to send their questions and related figures to the AI service. */
export async function hasAiConsent(userId: number): Promise<boolean> {
  const [row] = await db.select({ at: users.aiConsentAt }).from(users).where(eq(users.id, userId));
  return Boolean(row?.at);
}
