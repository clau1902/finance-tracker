import { NextRequest, NextResponse } from "next/server";
import { parseId } from "@/lib/params";
import { db } from "@/lib/db";
import { accounts, transactions } from "@/lib/schema";
import { eq, and, or, isNotNull, inArray } from "drizzle-orm";
import { requireAuth, validateOrigin } from "@/lib/api";
import { getBalance, getTransactions } from "@/lib/truelayer";
import { importBankTransactions } from "@/lib/bank-import";

async function pairTransfers(userId: number): Promise<number> {
  // Get all TrueLayer-linked accounts for this user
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
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .set({ type: "transfer" as any, categoryId: null })
      .where(and(eq(transactions.userId, userId), inArray(transactions.id, [...toMark])));
  }

  return toMark.size / 2;
}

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
    if (!account.externalAccountId || !account.externalAccessToken) {
      return NextResponse.json({ error: "Not a connected bank account" }, { status: 400 });
    }

    const accessToken = account.externalAccessToken;

    // Refresh balance
    const balance = await getBalance(accessToken, account.externalAccountId);
    if (balance === null) {
      // Token likely expired — tell the client to reconnect
      return NextResponse.json(
        { error: "Bank session expired. Please reconnect your bank.", code: "TOKEN_EXPIRED" },
        { status: 401 }
      );
    }

    await db
      .update(accounts)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .set({ balance: String(balance.current), currency: balance.currency } as any)
      .where(eq(accounts.id, accountId));

    // Import new transactions (dedupes, categorizes, flags transfers)
    const tlTransactions = await getTransactions(accessToken, account.externalAccountId);
    const { imported, categorized } = await importBankTransactions({
      userId: userId!,
      accountId,
      bankTransactions: tlTransactions,
    });

    // Detect and mark paired inter-account transfers
    const transferPairs = await pairTransfers(userId!);

    return NextResponse.json({ success: true, newTransactions: imported, transferPairs, categorized, balance: balance.current });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Sync failed" }, { status: 500 });
  }
}
