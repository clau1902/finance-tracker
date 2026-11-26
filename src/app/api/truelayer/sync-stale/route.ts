import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts } from "@/lib/schema";
import { applyRateLimit, requireAuth, validateOrigin } from "@/lib/api";
import { syncBankAccount } from "@/lib/bank-sync";
import { isBackedOff, recordSyncFailure, recordSyncSuccess } from "@/lib/sync-backoff";
import { safeError } from "@/lib/safe-error";

/** Accounts synced more recently than this are left alone. */
export const STALE_AFTER_MS = 30 * 60 * 1000;
const MAX_ACCOUNTS_PER_CALL = 10;

/**
 * Called by the app shell on load and periodically: refreshes the user's bank
 * accounts that haven't been synced lately, and reports which connections need
 * the user to reconnect their bank.
 */
export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`sync-stale:${userId}`, 10);
  if (rl) return rl;

  try {
    const linked = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.userId, userId!), eq(accounts.retired, false), isNotNull(accounts.externalAccountId)));

    const needsReconnect = linked.filter((a) => a.needsReconnect).map((a) => ({ id: a.id, name: a.name }));
    const cutoff = Date.now() - STALE_AFTER_MS;
    const due = linked.filter(
      (a) => !a.needsReconnect && (!a.lastSyncedAt || a.lastSyncedAt.getTime() < cutoff)
    );
    // Accounts whose last attempts failed wait longer before the next automatic try.
    const stale = due.filter((a) => !isBackedOff(a.id)).slice(0, MAX_ACCOUNTS_PER_CALL);
    const backedOff = due.length - due.filter((a) => !isBackedOff(a.id)).length;

    let imported = 0;
    let failed = 0;
    // One at a time: accounts from one bank share a refresh token.
    for (const account of stale) {
      const outcome = await syncBankAccount({
        id: account.id,
        userId: userId!,
        externalAccountId: account.externalAccountId!,
        externalAccessToken: account.externalAccessToken,
        externalRefreshToken: account.externalRefreshToken,
        externalTokenExpiresAt: account.externalTokenExpiresAt,
        connectedAt: account.connectedAt,
        lastSyncedAt: account.lastSyncedAt,
      });
      if (outcome.status === "ok") {
        imported += outcome.imported;
        recordSyncSuccess(account.id);
      } else if (outcome.status === "needs_reconnect") {
        needsReconnect.push({ id: account.id, name: account.name });
        recordSyncSuccess(account.id); // the reconnect banner takes over; nothing to back off from
      } else {
        failed++;
        recordSyncFailure(account.id);
      }
    }

    return NextResponse.json({ synced: stale.length - failed, imported, failed, backedOff, needsReconnect });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Sync failed" }, { status: 500 });
  }
}
