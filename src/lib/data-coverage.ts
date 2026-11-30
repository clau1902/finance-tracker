/**
 * How complete and recent the user's data is, so the AI assistant can say "I
 * only have your data since September" or "your bank has not updated for 12
 * days" instead of answering confidently from a partial picture. Pure: no
 * database access.
 */
import { credentialExpiry } from "@/lib/bank-policy";

export interface CoverageAccount {
  name: string;
  type: string;
  /** Set when the account is linked to a bank. */
  bankLinked: boolean;
  connectedAt: Date | null;
  lastSyncedAt: Date | null;
  needsReconnect: boolean;
  /** Dates of the account's transactions; null with none. */
  firstTransaction: Date | null;
  lastTransaction: Date | null;
  transactionCount: number;
}

export type AccountDataStatus =
  | "manual" // typed in by hand: only as complete as the user keeps it
  | "up_to_date"
  | "not_synced_recently" // linked, credentials fine, but no sync for over a day
  | "never_synced"
  | "needs_reconnect"; // the bank connection has ended; the user must reconnect

export interface RecentSpendingCategories {
  /** Expense transactions in the recent window, and how many of them have no category. */
  expenseCount: number;
  uncategorizedCount: number;
}

/** Without a sync for this long, a linked account counts as behind (the app syncs whenever it is open). */
export const STALE_AFTER_HOURS = 24;
/** Banks hand over about this many days of history when an account is first connected. */
export const BANK_HISTORY_DAYS = 90;
/** Above this share of recent expenses with no category, category answers are unreliable. */
const UNCATEGORIZED_WARN_SHARE = 0.2;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const daysBetween = (from: Date, to: Date) => Math.floor((to.getTime() - from.getTime()) / DAY_MS);

function statusOf(a: CoverageAccount, now: Date): AccountDataStatus {
  if (!a.bankLinked) return "manual";
  if (a.needsReconnect || credentialExpiry(a, now) !== null) return "needs_reconnect";
  if (!a.lastSyncedAt) return "never_synced";
  return now.getTime() - a.lastSyncedAt.getTime() > STALE_AFTER_HOURS * HOUR_MS ? "not_synced_recently" : "up_to_date";
}

export function computeCoverage(input: {
  accounts: CoverageAccount[];
  recent: RecentSpendingCategories;
  /** Length of the window `recent` covers, in days. */
  recentDays: number;
  now: Date;
}) {
  const { now } = input;
  const accounts = input.accounts.map((a) => {
    const status = statusOf(a, now);
    return {
      name: a.name,
      type: a.type,
      source: a.bankLinked ? ("bank" as const) : ("entered by hand" as const),
      status,
      lastSynced: a.lastSyncedAt ? isoDay(a.lastSyncedAt) : null,
      daysSinceSync: a.lastSyncedAt ? daysBetween(a.lastSyncedAt, now) : null,
      transactionCount: a.transactionCount,
      firstTransaction: a.firstTransaction ? isoDay(a.firstTransaction) : null,
      lastTransaction: a.lastTransaction ? isoDay(a.lastTransaction) : null,
    };
  });

  const firsts = input.accounts.flatMap((a) => (a.firstTransaction ? [a.firstTransaction] : []));
  const first = firsts.length > 0 ? new Date(Math.min(...firsts.map((d) => d.getTime()))) : null;
  const historyDays = first ? daysBetween(first, now) : 0;
  const total = input.accounts.reduce((sum, a) => sum + a.transactionCount, 0);

  const { expenseCount, uncategorizedCount } = input.recent;
  const uncategorizedShare = expenseCount > 0 ? Math.round((uncategorizedCount / expenseCount) * 100) / 100 : 0;

  const notes: string[] = [];
  if (total === 0) {
    notes.push("There are no transactions yet, so there is nothing to answer questions from.");
  } else if (first) {
    notes.push(`The earliest transaction is from ${isoDay(first)} (${historyDays} days ago). Questions about earlier periods cannot be answered.`);
  }
  if (accounts.some((a) => a.source === "bank")) {
    notes.push(
      `A bank connection brings in about the last ${BANK_HISTORY_DAYS} days when it is first made, then new transactions. Older history is only there if it was entered by hand.`
    );
  }
  for (const a of accounts) {
    if (a.status === "needs_reconnect") {
      notes.push(`"${a.name}": the bank connection has ended, so no new transactions arrive. The user can reconnect it on the Accounts page.`);
    } else if (a.status === "not_synced_recently") {
      notes.push(`"${a.name}": last updated from the bank ${a.daysSinceSync} day(s) ago, so the newest transactions may be missing.`);
    } else if (a.status === "never_synced") {
      notes.push(`"${a.name}" is linked to a bank but has not been updated yet.`);
    } else if (a.status === "manual" && a.lastTransaction) {
      notes.push(`"${a.name}" is entered by hand; its latest transaction is from ${a.lastTransaction}, and anything not entered is missing.`);
    }
  }
  if (expenseCount >= 5 && uncategorizedShare > UNCATEGORIZED_WARN_SHARE) {
    notes.push(
      `${Math.round(uncategorizedShare * 100)}% of the last ${input.recentDays} days of expenses have no category, so category figures understate some areas.`
    );
  }

  return {
    today: isoDay(now),
    accounts,
    totalTransactions: total,
    firstTransaction: first ? isoDay(first) : null,
    historyDays,
    recentExpenses: { days: input.recentDays, count: expenseCount, uncategorized: uncategorizedCount, uncategorizedShare },
    notes,
  };
}
