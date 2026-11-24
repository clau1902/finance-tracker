import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/schema";

/** The user's main currency (budgets are set in it). Falls back to USD if the user is missing. */
export async function getUserCurrency(userId: number): Promise<string> {
  const [row] = await db.select({ currency: users.currency }).from(users).where(eq(users.id, userId));
  return row?.currency ?? "USD";
}
