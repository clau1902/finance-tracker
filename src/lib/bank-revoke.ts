import { and, eq, isNotNull, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts } from "@/lib/schema";
import { decryptSecret } from "@/lib/secret-box";
import { deleteCredential, refreshAccessToken } from "@/lib/truelayer";

/** Longest we wait for the bank side before carrying on with the deletion. */
const OVERALL_TIMEOUT_MS = 15_000;

export interface RevokeResult {
  /** Bank connections TrueLayer confirmed as deleted. */
  revoked: number;
  /** Connections we could not cancel (they lapse on their own). */
  failed: number;
}

/**
 * Best effort: cancels the user's bank connections at TrueLayer so access ends
 * when they delete their account, instead of lapsing later on its own. Never
 * throws; the caller deletes the account whatever happens here. Accounts from
 * the same bank connection share one credential, so each connection is
 * cancelled once.
 */
export async function revokeUserBankAccess(userId: number): Promise<RevokeResult> {
  const result: RevokeResult = { revoked: 0, failed: 0 };

  const work = async () => {
    const rows = await db
      .select({ access: accounts.externalAccessToken, refresh: accounts.externalRefreshToken })
      .from(accounts)
      .where(
        and(
          eq(accounts.userId, userId),
          or(isNotNull(accounts.externalAccessToken), isNotNull(accounts.externalRefreshToken))
        )
      );

    const connections = new Map<string, { access: string | null; refresh: string | null }>();
    for (const row of rows) {
      try {
        const access = row.access ? decryptSecret(row.access, "access") : null;
        const refresh = row.refresh ? decryptSecret(row.refresh, "refresh") : null;
        const key = refresh ?? access;
        if (key && !connections.has(key)) connections.set(key, { access, refresh });
      } catch {
        result.failed++; // unreadable (wrong or missing BANK_TOKEN_KEY)
      }
    }

    await Promise.all(
      [...connections.values()].map(async ({ access, refresh }) => {
        try {
          let token = access;
          // The stored access token is probably expired: get a fresh one first.
          if (refresh && process.env.TRUELAYER_CLIENT_ID && process.env.TRUELAYER_CLIENT_SECRET) {
            token = (await refreshAccessToken(refresh, process.env.TRUELAYER_CLIENT_ID, process.env.TRUELAYER_CLIENT_SECRET)).accessToken;
          }
          if (!token) throw new Error("no usable token");
          await deleteCredential(token);
          result.revoked++;
        } catch (err) {
          result.failed++;
          console.error("[bank] Could not cancel a bank connection at TrueLayer:", err instanceof Error ? err.message : "unknown error");
        }
      })
    );
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, OVERALL_TIMEOUT_MS);
      }),
    ]);
  } catch (err) {
    console.error("[bank] Bank access cleanup failed:", err instanceof Error ? err.message : "unknown error");
  } finally {
    clearTimeout(timer);
  }
  return result;
}
