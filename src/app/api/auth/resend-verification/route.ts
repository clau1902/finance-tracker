import { NextRequest, NextResponse } from "next/server";
import { asc, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { users } from "@/lib/schema";
import { applyRateLimit, validateOrigin } from "@/lib/api";
import { checkRateLimit } from "@/lib/rate-limit";
import { isEmailVerificationRequired, sendVerification } from "@/lib/email-verification";
import { safeError } from "@/lib/safe-error";

const schema = z.object({ email: z.string().trim().toLowerCase().email() });

const GENERIC = { message: "If that address still needs confirming, we have sent a new link." };

/**
 * Sends a new confirmation link. The answer is the same whether or not the
 * address has an account, so this cannot be used to find out who is registered.
 */
export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const ip = req.headers.get("x-forwarded-for") ?? "unknown";
  const rl = applyRateLimit(`resend-verification:${ip}`, 5);
  if (rl) return rl;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid email" }, { status: 400 });
  }
  const { email } = parsed.data;

  // Nobody gets more than 3 emails per 10 minutes, even from many addresses of their own.
  if (!isEmailVerificationRequired() || !checkRateLimit(`resend-verification-email:${email}`, 3, 10 * 60_000).allowed) {
    return NextResponse.json(GENERIC);
  }

  try {
    const [user] = await db
      .select({ id: users.id, email: users.email, verifiedAt: users.emailVerifiedAt })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .orderBy(asc(users.id))
      .limit(1);

    if (user && !user.verifiedAt) {
      try {
        await sendVerification(user.id, user.email);
      } catch (err) {
        console.error("Failed to send confirmation email:", safeError(err));
      }
    }
  } catch (err) {
    console.error(safeError(err));
  }
  return NextResponse.json(GENERIC);
}
