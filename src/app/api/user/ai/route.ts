import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/schema";
import { applyRateLimit, requireAuth, validateOrigin } from "@/lib/api";
import { aiConsentSchema } from "@/lib/validate";
import { hasAiConsent, isAiConfigured } from "@/lib/ai-consent";
import { safeError } from "@/lib/safe-error";

/** Whether the assistant exists on this installation, and whether this user has agreed to use it. */
export async function GET() {
  const { userId, error } = await requireAuth();
  if (error) return error;

  try {
    return NextResponse.json({ available: isAiConfigured(), enabled: await hasAiConsent(userId!) });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to load the assistant setting" }, { status: 500 });
  }
}

/** Turns the assistant on (the user agrees to send questions and related figures to the AI service) or off. */
export async function PATCH(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`user-ai:${userId}`, 20);
  if (rl) return rl;

  try {
    const parsed = aiConsentSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid input" }, { status: 400 });
    }
    if (parsed.data.enabled && !isAiConfigured()) {
      return NextResponse.json({ error: "The assistant is not available on this installation" }, { status: 409 });
    }

    await db
      .update(users)
      .set({ aiConsentAt: parsed.data.enabled ? new Date() : null })
      .where(eq(users.id, userId!));
    return NextResponse.json({ available: isAiConfigured(), enabled: parsed.data.enabled });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to update the assistant setting" }, { status: 500 });
  }
}
