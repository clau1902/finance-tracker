import { NextRequest, NextResponse } from "next/server";
import { requireAuth, applyRateLimit } from "@/lib/api";
import { buildAuthUrl } from "@/lib/truelayer";

export async function GET(req: NextRequest) {
  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`truelayer-connect:${userId}`, 20);
  if (rl) return rl;

  const origin = process.env.AUTH_URL?.replace(/\/$/, "") ?? new URL(req.url).origin;
  const redirectUri = `${origin}/api/truelayer/callback`;

  const url = buildAuthUrl(
    process.env.TRUELAYER_CLIENT_ID!,
    redirectUri
  );

  return NextResponse.json({ url });
}
