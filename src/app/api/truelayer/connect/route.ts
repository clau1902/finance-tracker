import { NextRequest, NextResponse } from "next/server";
import { requireAuth, applyRateLimit } from "@/lib/api";
import { buildAuthUrl } from "@/lib/truelayer";
import { assertSecretKeyConfigured, SecretConfigError } from "@/lib/secret-box";
import { safeError } from "@/lib/safe-error";

export async function GET(req: NextRequest) {
  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`truelayer-connect:${userId}`, 20);
  if (rl) return rl;

  // Don't send the user through the bank's consent screen if we couldn't store what comes back.
  try {
    assertSecretKeyConfigured();
  } catch (err) {
    if (err instanceof SecretConfigError) {
      console.error("[truelayer-connect]", safeError(err));
      return NextResponse.json(
        { error: "Bank connections are unavailable: the server's BANK_TOKEN_KEY is missing or invalid." },
        { status: 503 }
      );
    }
    throw err;
  }

  const origin = process.env.AUTH_URL?.replace(/\/$/, "") ?? new URL(req.url).origin;
  const redirectUri = `${origin}/api/truelayer/callback`;

  const url = buildAuthUrl(
    process.env.TRUELAYER_CLIENT_ID!,
    redirectUri
  );

  return NextResponse.json({ url });
}
