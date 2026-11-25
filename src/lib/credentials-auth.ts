import { asc, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "@/lib/db";
import { users } from "@/lib/schema";

export const credentialsSchema = z.object({
  // Capital letters and stray spaces in an email address never make it a different person.
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
}

/**
 * Checks an email and password. The address is matched without regard to case,
 * so people who signed up as `Ana@Example.com` can sign in as `ana@example.com`
 * (and the reverse). If old data somehow holds two accounts for one address,
 * the password decides which of them it is.
 */
export async function authenticate(credentials: unknown): Promise<AuthenticatedUser | null> {
  const parsed = credentialsSchema.safeParse(credentials);
  if (!parsed.success) return null;

  const candidates = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${parsed.data.email}`)
    .orderBy(asc(users.id));

  for (const user of candidates) {
    if (await bcrypt.compare(parsed.data.password, user.password)) {
      return { id: String(user.id), email: user.email, name: user.name };
    }
  }
  return null;
}
