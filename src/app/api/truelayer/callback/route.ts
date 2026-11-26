import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/api";
import {
  exchangeCode,
  getAccounts,
  getBalance,
  getTransactions,
  mapAccountType,
  colorForType,
} from "@/lib/truelayer";
import { db } from "@/lib/db";
import { accounts } from "@/lib/schema";
import { and, eq } from "drizzle-orm";
import { importBankTransactions } from "@/lib/bank-import";
import { assertSecretKeyConfigured, encryptSecret } from "@/lib/secret-box";
import { safeError } from "@/lib/safe-error";

export async function GET(req: NextRequest) {
  const origin = process.env.AUTH_URL?.replace(/\/$/, "") ?? new URL(req.url).origin;
  const errorUrl = `${origin}/dashboard?bank_error=1`;
  const successUrl = `${origin}/dashboard?bank_connected=1`;

  const { userId, error } = await requireAuth();
  if (error) return NextResponse.redirect(errorUrl);

  const params = req.nextUrl.searchParams;
  const code = params.get("code");
  const errorParam = params.get("error");

  if (errorParam || !code) {
    return NextResponse.redirect(errorUrl);
  }

  try {
    // Exchanging the code consumes it at the bank, so make sure we can store the tokens first.
    assertSecretKeyConfigured();

    const redirectUri = `${origin}/api/truelayer/callback`;

    const tokens = await exchangeCode(
      code,
      process.env.TRUELAYER_CLIENT_ID!,
      process.env.TRUELAYER_CLIENT_SECRET!,
      redirectUri
    );

    const accessToken = tokens.accessToken;
    // Tokens are stored encrypted; this throws (and nothing is stored) if BANK_TOKEN_KEY is missing.
    const storedAccess = encryptSecret(accessToken, "access");
    const storedRefresh = tokens.refreshToken ? encryptSecret(tokens.refreshToken, "refresh") : null;
    const tlAccounts = await getAccounts(accessToken);

    for (const tlAccount of tlAccounts) {
      // Find existing or insert new account
      let dbAccountId: number;

      const existing = await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.userId, userId!),
            eq(accounts.externalAccountId, tlAccount.account_id)
          )
        )
        .limit(1);

      if (existing.length > 0) {
        dbAccountId = existing[0].id;
        // Store the new tokens and currency so syncing works after a reconnect
        await db
          .update(accounts)
          .set({
            externalAccessToken: storedAccess,
            externalRefreshToken: storedRefresh,
            externalTokenExpiresAt: tokens.expiresAt,
            needsReconnect: false,
            connectedAt: new Date(),
            currency: tlAccount.currency,
          })
          .where(eq(accounts.id, dbAccountId));
      } else {
        const balance = await getBalance(accessToken, tlAccount.account_id).catch(() => null);
        const type = mapAccountType(tlAccount.account_type);

        const [inserted] = await db
          .insert(accounts)
          .values({
            userId: userId!,
            name: tlAccount.display_name || tlAccount.provider.display_name,
            type,
            balance: String(balance?.current ?? 0),
            currency: tlAccount.currency,
            color: colorForType(type),
            externalAccountId: tlAccount.account_id,
            externalAccessToken: storedAccess,
            externalRefreshToken: storedRefresh,
            externalTokenExpiresAt: tokens.expiresAt,
            lastSyncedAt: new Date(),
            connectedAt: new Date(),
          })
          .returning({ id: accounts.id });

        dbAccountId = inserted.id;
      }

      // Sync transactions for this account
      const tlTransactions = await getTransactions(accessToken, tlAccount.account_id);

      await importBankTransactions({
        userId: userId!,
        accountId: dbAccountId,
        bankTransactions: tlTransactions,
      });
    }

    return NextResponse.redirect(successUrl);
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.redirect(errorUrl);
  }
}
