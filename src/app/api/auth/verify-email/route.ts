import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { applyRateLimit, validateOrigin } from "@/lib/api";
import { confirmEmail } from "@/lib/email-verification";
import { safeError } from "@/lib/safe-error";

const schema = z.object({ token: z.string().min(1).max(200) });

/** Confirms an email address from the link in the confirmation email. */
export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const ip = req.headers.get("x-forwarded-for") ?? "unknown";
  const rl = applyRateLimit(`verify-email:${ip}`, 10);
  if (rl) return rl;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "This link is invalid or has expired." }, { status: 400 });
  }

  try {
    if (!(await confirmEmail(parsed.data.token))) {
      return NextResponse.json({ error: "This link is invalid or has expired." }, { status: 400 });
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
