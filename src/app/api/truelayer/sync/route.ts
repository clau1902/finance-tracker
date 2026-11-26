import { NextRequest, NextResponse } from "next/server";
import { parseId } from "@/lib/params";
import { db } from "@/lib/db";
import { accounts } from "@/lib/schema";
import { eq, and } from "drizzle-orm";
import { requireAuth, validateOrigin } from "@/lib/api";
import { syncBankAccount } from "@/lib/bank-sync";
import { safeError } from "@/lib/safe-error";

export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  try {
    const body = await req.json().catch(() => null);
    const accountId = parseId(String(body?.accountId ?? ""));
    if (accountId === null) {
      return NextResponse.json({ error: "A valid accountId is required" }, { status: 400 });
    }

    const [account] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId!)));

    if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });
    if (!account.externalAccountId) {
      return NextResponse.json({ error: "Not a connected bank account" }, { status: 400 });
    }

    const outcome = await syncBankAccount({
      id: account.id,
      userId: userId!,
      externalAccountId: account.externalAccountId,
      externalAccessToken: account.externalAccessToken,
      externalRefreshToken: account.externalRefreshToken,
      externalTokenExpiresAt: account.externalTokenExpiresAt,
      connectedAt: account.connectedAt,
      lastSyncedAt: account.lastSyncedAt,
    });

    if (outcome.status === "needs_reconnect") {
      return NextResponse.json(
        { error: "Bank session expired. Please reconnect your bank.", code: "TOKEN_EXPIRED" },
        { status: 401 }
      );
    }
    if (outcome.status === "error") {
      return NextResponse.json({ error: outcome.message }, { status: 502 });
    }

    return NextResponse.json({
      success: true,
      newTransactions: outcome.imported,
      transferPairs: outcome.transferPairs,
      categorized: outcome.categorized,
      balance: outcome.balance,
    });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Sync failed" }, { status: 500 });
  }
}
