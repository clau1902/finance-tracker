/** Database lookups behind the AI assistant's tools. Every query is limited to one user. */
import { and, count, desc, eq, gte, inArray, isNull, lte, max, min, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, categories, transactions } from "@/lib/schema";
import { parseDate, parseRangeEnd } from "@/lib/dates";
import { cleanToolOutput } from "@/lib/chat-guard";
import { matchesChatDescription } from "@/lib/chat-description-search";
import { getExchangeRates } from "@/lib/fx";
import { getUserCurrency } from "@/lib/user-currency";
import { getRecurringPayments } from "@/lib/recurring-data";
import { isoDay } from "@/lib/recurring";
import {
  compareSpending,
  comparisonPeriods,
  summarize,
  toMain,
  type SpendRow,
  type YearMonth,
} from "@/lib/spending-analysis";
import { listUpcoming } from "@/lib/upcoming-bills";
import { computeCoverage } from "@/lib/data-coverage";

export interface TransactionFilters {
  type?: "income" | "expense" | "all";
  search?: string;
  category?: string;
  combineMatchingCategories?: boolean;
  fromDate?: string;
  toDate?: string;
}

const UNCATEGORIZED = "Uncategorized";

/** The WHERE conditions for a set of filters, or an explanation of what is wrong with them. */
async function buildConditions(userId: number, f: Omit<TransactionFilters, "type"> & { type?: TransactionFilters["type"] | "both" }): Promise<{ conditions: SQL[] } | { error: string; availableCategories?: string[] }> {
  const conditions: SQL[] = [eq(transactions.userId, userId)];
  if (f.type === "both") conditions.push(inArray(transactions.type, ["income", "expense"]));
  else if (f.type && f.type !== "all") conditions.push(eq(transactions.type, f.type));
  if (f.fromDate) {
    const from = parseDate(f.fromDate);
    if (!from) return { error: `Invalid fromDate: ${f.fromDate}` };
    conditions.push(gte(transactions.date, from));
  }
  if (f.toDate) {
    // A date-only toDate includes that whole day.
    const to = parseRangeEnd(f.toDate);
    if (!to) return { error: `Invalid toDate: ${f.toDate}` };
    conditions.push(lte(transactions.date, to));
  }
  if (f.search) conditions.push(matchesChatDescription(transactions.description, f.search));
  if (f.category) {
    // A category that does not exist must not quietly come out as "you spent nothing".
    const own = await db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.userId, userId));
    const wanted = f.category.trim().toLowerCase();
    const named = own.filter((c) =>
      c.name.trim().toLowerCase() === wanted || String(cleanToolOutput(c.name, "category")).toLowerCase() === wanted
    );
    const wantsUncategorized = wanted === UNCATEGORIZED.toLowerCase();
    if (named.length === 0 && !wantsUncategorized) {
      return { error: `There is no category called "${f.category}".`, availableCategories: own.map((c) => c.name) };
    }
    const ids = named.map(c => c.id);
    const matches: SQL[] = [];
    if (ids.length) matches.push(inArray(transactions.categoryId, ids));
    if (wantsUncategorized) matches.push(isNull(transactions.categoryId));
    conditions.push(or(...matches)!);
    if (ids.length > 1 && !f.combineMatchingCategories) {
      // Unassigned rows belong to the same bucket as the built-in Uncategorized category.
      const builtin = named.find(c => c.name === UNCATEGORIZED);
      const bucket = wantsUncategorized && builtin
        ? sql<number>`coalesce(${transactions.categoryId}, ${builtin.id})`
        : transactions.categoryId;
      const active = await db.select({ bucket }).from(transactions)
        .where(and(...conditions)).groupBy(sql`1`).limit(2);
      if (active.length > 1) return { error: "Several categories match these transactions. Ask whether to combine them." };
      if (!active.length) conditions.push(sql`false`);
      else if (active[0].bucket === null) conditions.push(isNull(bucket));
      else conditions.push(sql`${bucket} = ${active[0].bucket}`);
    }
  }
  return { conditions };
}

const columns = {
  description: transactions.description,
  amount: transactions.amount,
  type: transactions.type,
  date: transactions.date,
  category: categories.name,
  account: accounts.name,
  currency: accounts.currency,
};

function selectTransactions(conditions: SQL[]) {
  return db
    .select(columns)
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(...conditions));
}

/** Every matching transaction (no cap: totals must cover all of them). */
async function fetchSpendRows(conditions: SQL[]): Promise<SpendRow[]> {
  const rows = await selectTransactions(conditions);
  return rows.map((r) => ({
    date: new Date(r.date),
    amount: parseFloat(String(r.amount)),
    currency: r.currency,
    category: r.category ?? UNCATEGORIZED,
    description: r.description,
  }));
}

async function inMainCurrency(userId: number, rows: SpendRow[]) {
  const currency = await getUserCurrency(userId);
  const rates = rows.some((r) => r.currency !== currency) ? await getExchangeRates(currency) : {};
  return { currency, ...toMain(rows, currency, rates) };
}

/** The newest matching transactions, saying how many matched in all. */
export async function findTransactions(userId: number, filters: TransactionFilters, limit: number) {
  const built = await buildConditions(userId, filters);
  if ("error" in built) return built;

  const [rows, [matching]] = await Promise.all([
    selectTransactions(built.conditions).orderBy(desc(transactions.date)).limit(limit),
    db
      .select({ total: count() })
      .from(transactions)
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(and(...built.conditions)),
  ]);
  const totalMatching = Number(matching?.total ?? 0);

  return {
    totalMatching,
    shown: rows.length,
    ...(totalMatching > rows.length && {
      note: "This list is cut off. Do not add it up: use getSpendingTotal for totals and counts.",
    }),
    transactions: rows.map((t) => ({
      description: t.description,
      amount: parseFloat(String(t.amount)),
      type: t.type,
      date: isoDay(new Date(t.date)),
      category: t.category ?? UNCATEGORIZED,
      account: t.account,
      currency: t.currency,
    })),
  };
}

/**
 * How much, how often and where, over all matching transactions, in the main currency.
 * `both` gives income and expenses side by side (transfers between own accounts are in neither).
 */
export async function getSpendingTotal(
  userId: number,
  filters: Omit<TransactionFilters, "type"> & { type: "income" | "expense" | "both" }
) {
  const { type, ...rest } = filters;
  const built = await buildConditions(userId, filters);
  if ("error" in built) return built;
  const one = async (kind: "income" | "expense") => {
    const where = type === "both" ? [...built.conditions, eq(transactions.type, kind)] : built.conditions;
    const { currency, rows, notes } = await inMainCurrency(userId, await fetchSpendRows(where));
    return { currency, ...summarize(rows), notes };
  };
  if (type !== "both") return { type, filters: rest, ...await one(type) };
  const [income, expenses] = await Promise.all([one("income"), one("expense")]);
  return {
    type,
    filters: rest,
    currency: income.currency,
    income,
    expenses,
    net: Math.round((income.total - expenses.total) * 100) / 100,
    notes: [...new Set([...income.notes, ...expenses.notes])],
  };
}

/** What changed in spending between two months. */
export async function getMonthComparison(userId: number, a: YearMonth, b: YearMonth, now: Date = new Date()) {
  const periods = comparisonPeriods(a, b, now);
  if (!periods) return { error: "Choose two different months that have already started." };
  const { earlier, later, sameDaysOnly } = periods;

  const inPeriod = (p: typeof earlier) =>
    and(gte(transactions.date, p.from), lte(transactions.date, p.to))!;
  const fetched = await fetchSpendRows([
    eq(transactions.userId, userId),
    eq(transactions.type, "expense"),
    or(inPeriod(earlier), inPeriod(later))!,
  ]);
  const { currency, rows, notes } = await inMainCurrency(userId, fetched);
  const within = (p: typeof earlier) => rows.filter((r) => r.date >= p.from && r.date <= p.to);

  if (sameDaysOnly) {
    notes.unshift(`${later.month} is not over, so only days 1 to ${later.days} are compared with days 1 to ${earlier.days} of ${earlier.month}.`);
  }
  if (within(earlier).length === 0) notes.push(`There is no spending recorded for that part of ${earlier.month}.`);

  return {
    currency,
    earlierMonth: earlier.month,
    laterMonth: later.month,
    sameDaysOnly,
    daysCompared: { earlier: earlier.days, later: later.days },
    ...compareSpending(within(earlier), within(later)),
    notes,
  };
}

const MAX_DAYS_AHEAD = 92;

/** Recurring payments and income expected from today to a given day (default: end of this month). */
export async function getUpcomingBills(userId: number, untilDate: string | undefined, now: Date = new Date()) {
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  let until = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0));
  if (untilDate) {
    const parsed = parseDate(untilDate);
    if (!parsed || parsed < today) return { error: "untilDate must be a date from today onwards" };
    const latest = new Date(today.getTime() + MAX_DAYS_AHEAD * 24 * 60 * 60 * 1000);
    until = parsed > latest ? latest : parsed;
  }

  const [recurring, currency] = await Promise.all([getRecurringPayments(userId, now), getUserCurrency(userId)]);
  const rates = recurring.some((p) => p.currency !== currency) ? await getExchangeRates(currency) : {};
  return listUpcoming(recurring, today, until, currency, rates);
}

const COVERAGE_RECENT_DAYS = 90;

/** How complete and recent the user's data is (see data-coverage.ts). */
export async function getDataCoverage(userId: number, now: Date = new Date()) {
  const since = new Date(now.getTime() - COVERAGE_RECENT_DAYS * 24 * 60 * 60 * 1000);
  const [accountRows, perAccount, [recent]] = await Promise.all([
    // Only the columns about the connection's state: never the stored bank tokens.
    db
      .select({
        id: accounts.id,
        name: accounts.name,
        type: accounts.type,
        externalAccountId: accounts.externalAccountId,
        connectedAt: accounts.connectedAt,
        lastSyncedAt: accounts.lastSyncedAt,
        needsReconnect: accounts.needsReconnect,
      })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.retired, false))),
    db
      .select({ accountId: transactions.accountId, first: min(transactions.date), last: max(transactions.date), total: count() })
      .from(transactions)
      .where(eq(transactions.userId, userId))
      .groupBy(transactions.accountId),
    db
      .select({
        expenseCount: count(),
        uncategorizedCount: sql<number>`count(*) filter (where ${transactions.categoryId} is null)`,
      })
      .from(transactions)
      .where(and(eq(transactions.userId, userId), eq(transactions.type, "expense"), gte(transactions.date, since))),
  ]);

  const stats = new Map(perAccount.map((r) => [r.accountId, r]));
  return computeCoverage({
    accounts: accountRows.map((a) => {
      const s = stats.get(a.id);
      return {
        name: a.name,
        type: a.type,
        bankLinked: !!a.externalAccountId,
        connectedAt: a.connectedAt,
        lastSyncedAt: a.lastSyncedAt,
        needsReconnect: a.needsReconnect,
        firstTransaction: s?.first ? new Date(s.first) : null,
        lastTransaction: s?.last ? new Date(s.last) : null,
        transactionCount: Number(s?.total ?? 0),
      };
    }),
    recent: { expenseCount: Number(recent?.expenseCount ?? 0), uncategorizedCount: Number(recent?.uncategorizedCount ?? 0) },
    recentDays: COVERAGE_RECENT_DAYS,
    now,
  });
}
