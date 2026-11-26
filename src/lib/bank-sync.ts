import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import { credentialExpiry } from "@/lib/bank-policy";
import {
  decryptSecret,
  encryptSecret,
  isEncrypted,
  assertSecretKeyConfigured,
  SecretConfigError,
  SecretDecryptionError,
} from "@/lib/secret-box";
import { db } from "@/lib/db";
import { accounts, transactions } from "@/lib/schema";
import {
  BankAuthError,
  getBalance,
  getTransactions,
  refreshAccessToken,
  type TrueLayerBalance,
  type TrueLayerTransaction,
} from "@/lib/truelayer";
import { importBankTransactions } from "@/lib/bank-import";
import { safeError } from "@/lib/safe-error";

/** Refresh the access token this long before it actually expires. */
const REFRESH_MARGIN_MS = 60_000;

export interface SyncableAccount {
  id: number;
  userId: number;
  externalAccountId: string;
  externalAccessToken: string | null;
  externalRefreshToken: string | null;
  externalTokenExpiresAt: Date | null;
  connectedAt: Date | null;
  lastSyncedAt: Date | null;
}

export type SyncOutcome =
  | { status: "ok"; imported: number; categorized: number; balance: number | null; transferPairs: number }
  | { status: "needs_reconnect" }
  | { status: "error"; message: string };

// A sync already running for an account is shared, not started twice. Refresh
// tokens must not be redeemed concurrently (banks can invalidate them).
// In-memory, so this holds for a single server instance.
const inFlight = new Map<number, Promise<SyncOutcome>>();

export function syncBankAccount(account: SyncableAccount): Promise<SyncOutcome> {
  const running = inFlight.get(account.id);
  if (running) return running;
  const started = runSync(account).finally(() => inFlight.delete(account.id));
  inFlight.set(account.id, started);
  return started;
}

/** Deletes stored bank credentials and flags the accounts for reconnect. */
async function wipeCredentials(where: ReturnType<typeof eq>) {
  await db
    .update(accounts)
    .set({ externalAccessToken: null, externalRefreshToken: null, externalTokenExpiresAt: null, needsReconnect: true })
    .where(where);
}

/**
 * Deletes refresh tokens that outlived our limits (see bank-policy). Called on
 * server start so unused credentials don't sit in the database. Returns how many accounts.
 */
export async function purgeExpiredBankCredentials(now: Date = new Date()): Promise<number> {
  const rows = await db
    .select({ id: accounts.id, connectedAt: accounts.connectedAt, lastSyncedAt: accounts.lastSyncedAt })
    .from(accounts)
    .where(isNotNull(accounts.externalRefreshToken));
  const expired = rows.filter((r) => credentialExpiry(r, now) !== null).map((r) => r.id);
  if (expired.length === 0) return 0;
  await wipeCredentials(inArray(accounts.id, expired));
  return expired.length;
}

async function runSync(account: SyncableAccount): Promise<SyncOutcome> {
  // Our own credential lifetime limit: past it, delete the tokens instead of using them.
  if (account.externalRefreshToken && credentialExpiry(account) !== null) {
    await wipeCredentials(eq(accounts.id, account.id));
    return { status: "needs_reconnect" };
  }

  let accessToken: string | null;
  let refreshToken: string | null;
  try {
    // Any sync may end by storing new tokens, which are always encrypted. Check the key
    // first: a refresh that succeeds at the bank but can't be stored would lose the
    // rotated refresh token and force the user to reconnect.
    assertSecretKeyConfigured();
    accessToken = account.externalAccessToken ? decryptSecret(account.externalAccessToken, "access") : null;
    refreshToken = account.externalRefreshToken ? decryptSecret(account.externalRefreshToken, "refresh") : null;
  } catch (err) {
    if (err instanceof SecretDecryptionError || err instanceof SecretConfigError) {
      // Not an expired bank connection, so don't wipe anything: the fix is the key (or reconnecting).
      console.error("[bank-sync]", safeError(err));
      return {
        status: "error",
        message: "Stored bank credentials can't be read. Check BANK_TOKEN_KEY, or reconnect your bank.",
      };
    }
    throw err;
  }
  let expiresAt = account.externalTokenExpiresAt;

  const refresh = async () => {
    const oldRefresh = refreshToken!;
    const tokens = await refreshAccessToken(
      oldRefresh,
      process.env.TRUELAYER_CLIENT_ID!,
      process.env.TRUELAYER_CLIENT_SECRET!
    );
    accessToken = tokens.accessToken;
    expiresAt = tokens.expiresAt;
    refreshToken = tokens.refreshToken ?? oldRefresh;

    await db
      .update(accounts)
      .set({
        externalAccessToken: encryptSecret(accessToken, "access"),
        externalTokenExpiresAt: expiresAt,
        externalRefreshToken: encryptSecret(refreshToken, "refresh"),
      })
      .where(eq(accounts.id, account.id));

    // Accounts from the same bank connection share one refresh token; if the
    // bank rotated it, keep the sibling accounts working too. Encryption uses a
    // random IV, so siblings are matched by their decrypted value, not in SQL.
    if (refreshToken !== oldRefresh) {
      const candidates = await db
        .select({ id: accounts.id, token: accounts.externalRefreshToken })
        .from(accounts)
        .where(and(eq(accounts.userId, account.userId), isNotNull(accounts.externalRefreshToken)));
      const siblingIds = candidates
        .filter((c) => {
          try {
            return decryptSecret(c.token!, "refresh") === oldRefresh;
          } catch {
            return false;
          }
        })
        .map((c) => c.id);
      if (siblingIds.length > 0) {
        await db
          .update(accounts)
          .set({ externalRefreshToken: encryptSecret(refreshToken, "refresh") })
          .where(inArray(accounts.id, siblingIds));
      }
    }
  };

  const fetchData = async (): Promise<{ balance: TrueLayerBalance | null; txs: TrueLayerTransaction[] }> => {
    const balance = await getBalance(accessToken!, account.externalAccountId);
    const txs = await getTransactions(accessToken!, account.externalAccountId);
    return { balance, txs };
  };

  try {
    // Proactively renew an expired (or unknown-age) access token.
    if (refreshToken && (!expiresAt || expiresAt.getTime() - Date.now() < REFRESH_MARGIN_MS)) {
      await refresh();
    }
    if (!accessToken) throw new BankAuthError("No access token stored");

    let data;
    try {
      data = await fetchData();
    } catch (err) {
      // Token rejected despite looking valid: renew once and retry.
      if (err instanceof BankAuthError && refreshToken) {
        await refresh();
        data = await fetchData();
      } else {
        throw err;
      }
    }

    if (data.balance) {
      await db
        .update(accounts)
        .set({ balance: String(data.balance.current), currency: data.balance.currency })
        .where(eq(accounts.id, account.id));
    }

    const { imported, categorized } = await importBankTransactions({
      userId: account.userId,
      accountId: account.id,
      bankTransactions: data.txs,
    });
    const transferPairs = await pairTransfers(account.userId);

    await db
      .update(accounts)
      .set({ lastSyncedAt: new Date(), needsReconnect: false })
      .where(eq(accounts.id, account.id));

    return { status: "ok", imported, categorized, balance: data.balance?.current ?? null, transferPairs };
  } catch (err) {
    if (err instanceof BankAuthError) {
      await db.update(accounts).set({ needsReconnect: true }).where(eq(accounts.id, account.id));
      return { status: "needs_reconnect" };
    }
    console.error("[bank-sync]", safeError(err));
    return { status: "error", message: "The bank could not be reached. Try again later." };
  }
}

/**
 * Encrypts bank tokens that were stored as plaintext before encryption existed.
 * Run on server start. Returns how many accounts were updated.
 */
export async function encryptLegacyBankCredentials(): Promise<number> {
  const rows = await db
    .select({ id: accounts.id, access: accounts.externalAccessToken, refresh: accounts.externalRefreshToken })
    .from(accounts)
    .where(or(isNotNull(accounts.externalAccessToken), isNotNull(accounts.externalRefreshToken)));

  let updated = 0;
  for (const row of rows) {
    const set: { externalAccessToken?: string; externalRefreshToken?: string } = {};
    if (row.access && !isEncrypted(row.access)) set.externalAccessToken = encryptSecret(row.access, "access");
    if (row.refresh && !isEncrypted(row.refresh)) set.externalRefreshToken = encryptSecret(row.refresh, "refresh");
    if (Object.keys(set).length === 0) continue;
    await db.update(accounts).set(set).where(eq(accounts.id, row.id));
    updated++;
  }
  return updated;
}

/** Marks matching expense/income pairs across the user's linked accounts as transfers. */
export async function pairTransfers(userId: number): Promise<number> {
  const linkedAccounts = await db
    .select({ id: accounts.id, currency: accounts.currency })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), isNotNull(accounts.externalAccountId)));

  if (linkedAccounts.length < 2) return 0;

  const accountIds = linkedAccounts.map((a) => a.id);
  const currencyByAccountId: Record<number, string> = Object.fromEntries(
    linkedAccounts.map((a) => [a.id, a.currency])
  );

  const candidates = await db
    .select({
      id: transactions.id,
      amount: transactions.amount,
      type: transactions.type,
      date: transactions.date,
      accountId: transactions.accountId,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        inArray(transactions.accountId, accountIds),
        or(eq(transactions.type, "income"), eq(transactions.type, "expense"))
      )
    );

  const toMark = new Set<number>();

  for (const tx of candidates) {
    if (toMark.has(tx.id) || tx.type !== "expense") continue;

    const txDate = new Date(tx.date).getTime();
    const txAmount = parseFloat(String(tx.amount));
    const txCurrency = currencyByAccountId[tx.accountId];

    const match = candidates.find(
      (other) =>
        !toMark.has(other.id) &&
        other.type === "income" &&
        other.accountId !== tx.accountId &&
        currencyByAccountId[other.accountId] === txCurrency &&
        parseFloat(String(other.amount)) === txAmount &&
        Math.abs(new Date(other.date).getTime() - txDate) <= 24 * 60 * 60 * 1000
    );

    if (match) {
      toMark.add(tx.id);
      toMark.add(match.id);
    }
  }

  if (toMark.size > 0) {
    await db
      .update(transactions)
      .set({ type: "transfer", categoryId: null })
      .where(and(eq(transactions.userId, userId), inArray(transactions.id, [...toMark])));
  }

  return toMark.size / 2;
}
