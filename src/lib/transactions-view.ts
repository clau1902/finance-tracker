/**
 * What the transactions page works out from the list it shows: day groups, totals,
 * the per-account breakdown, quick date ranges and the CSV export. No React here.
 */

export interface Transaction {
  id: number;
  description: string;
  amount: string;
  type: "income" | "expense" | "transfer";
  date: string;
  notes?: string | null;
  categoryId?: number | null;
  accountId?: number | null;
  externalId?: string | null;
  category?: { name: string; color: string; icon: string } | null;
  account?: { name: string; currency: string } | null;
}

export interface Category {
  id: number;
  name: string;
  type: string;
  color: string;
}

export interface Account {
  id: number;
  name: string;
  type: string;
  externalAccountId?: string | null;
}

export function getDateLabel(dateStr: string): string {
  const date = new Date(dateStr);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: date.getFullYear() !== today.getFullYear() ? "numeric" : undefined,
  });
}

/** Consecutive transactions on the same day, in the order given. */
export function groupByDate(transactions: Transaction[]): { label: string; items: Transaction[] }[] {
  const groups: { label: string; items: Transaction[] }[] = [];
  for (const tx of transactions) {
    const label = getDateLabel(tx.date);
    const last = groups[groups.length - 1];
    if (last && last.label === label) {
      last.items.push(tx);
    } else {
      groups.push({ label, items: [tx] });
    }
  }
  return groups;
}

export interface AccountBreakdownRow {
  account: Account;
  income: number;
  expense: number;
  net: number;
  currency: string;
}

export interface TransactionTotals {
  /** Income and expenses per currency; transfers are left out. */
  currencyTotals: Record<string, { income: number; expense: number }>;
  currencies: string[];
  isMultiCurrency: boolean;
  /** Plain sums, meaningful when there is a single currency. */
  totalIncome: number;
  totalExpense: number;
  accountBreakdown: AccountBreakdownRow[];
}

export function summarizeTransactions(filtered: Transaction[], accounts: Account[]): TransactionTotals {
  // Group totals by currency — exclude transfers
  const currencyTotals = filtered.reduce<Record<string, { income: number; expense: number }>>((acc, tx) => {
    if (tx.type === "transfer") return acc;
    const cur = tx.account?.currency ?? "USD";
    if (!acc[cur]) acc[cur] = { income: 0, expense: 0 };
    if (tx.type === "income") acc[cur].income += parseFloat(tx.amount);
    else acc[cur].expense += parseFloat(tx.amount);
    return acc;
  }, {});
  const currencies = Object.keys(currencyTotals);

  const totalIncome = filtered
    .filter((tx) => tx.type === "income")
    .reduce((sum, tx) => sum + parseFloat(tx.amount), 0);

  const totalExpense = filtered
    .filter((tx) => tx.type === "expense")
    .reduce((sum, tx) => sum + parseFloat(tx.amount), 0);

  // Per-account breakdown (only meaningful when showing all accounts)
  const accountBreakdown = accounts
    .filter((a) => filtered.some((tx) => tx.accountId === a.id))
    .map((a) => {
      const txs = filtered.filter((tx) => tx.accountId === a.id && tx.type !== "transfer");
      const income = txs.filter((tx) => tx.type === "income").reduce((s, tx) => s + parseFloat(tx.amount), 0);
      const expense = txs.filter((tx) => tx.type === "expense").reduce((s, tx) => s + parseFloat(tx.amount), 0);
      const currency = txs[0]?.account?.currency ?? "USD";
      return { account: a, income, expense, net: income - expense, currency };
    });

  return { currencyTotals, currencies, isMultiCurrency: currencies.length > 1, totalIncome, totalExpense, accountBreakdown };
}

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (year: number, month0: number, day: number) => `${year}-${pad(month0 + 1)}-${pad(day)}`;

/** Quick date ranges. An empty `to` means "up to now". */
export const DATE_PRESETS: { label: string; getRange: (now?: Date) => { from: string; to: string } }[] = [
  { label: "This month", getRange: (n = new Date()) => ({ from: ymd(n.getFullYear(), n.getMonth(), 1), to: "" }) },
  {
    label: "Last month",
    getRange: (n = new Date()) => {
      const m = n.getMonth() === 0 ? 11 : n.getMonth() - 1;
      const y = n.getMonth() === 0 ? n.getFullYear() - 1 : n.getFullYear();
      const last = new Date(y, m + 1, 0);
      return { from: ymd(y, m, 1), to: ymd(y, m, last.getDate()) };
    },
  },
  {
    label: "Last 3 months",
    getRange: (n = new Date()) => {
      const from = new Date(n.getFullYear(), n.getMonth() - 2, 1);
      return { from: ymd(from.getFullYear(), from.getMonth(), 1), to: "" };
    },
  },
  { label: "This year", getRange: (n = new Date()) => ({ from: `${n.getFullYear()}-01-01`, to: "" }) },
];

/**
 * One text cell, quoted. A cell that starts with = + - @ (or a tab or return) would run as a
 * formula when the file is opened in a spreadsheet, and bank descriptions are written by whoever
 * sent the payment, so those get a leading apostrophe, which spreadsheets show as plain text.
 */
function csvText(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildCsv(transactions: Transaction[]): string {
  const header = ["Date", "Description", "Type", "Amount", "Category", "Account"];
  const rows = transactions.map((tx) => [
    new Date(tx.date).toLocaleDateString(),
    csvText(tx.description),
    tx.type,
    tx.amount,
    csvText(tx.category?.name ?? ""),
    csvText(tx.account?.name ?? ""),
  ]);
  return [header, ...rows].map((r) => r.join(",")).join("\n");
}
