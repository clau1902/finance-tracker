import { describe, it, expect } from "vitest";
import { buildCsv, DATE_PRESETS, groupByDate, summarizeTransactions, type Account, type Transaction } from "@/lib/transactions-view";

const tx = (id: number, over: Partial<Transaction> = {}): Transaction => ({
  id, description: `SHOP ${id}`, amount: "10.00", type: "expense", date: "2026-11-10T12:00:00.000Z",
  accountId: 1, category: null, account: { name: "Main", currency: "EUR" }, ...over,
});
const accounts: Account[] = [{ id: 1, name: "Main", type: "checking" }, { id: 2, name: "Dollars", type: "checking" }, { id: 3, name: "Empty", type: "savings" }];

describe("summarizeTransactions", () => {
  it("adds income and expenses per currency and leaves transfers out", () => {
    const s = summarizeTransactions(
      [tx(1, { amount: "30" }), tx(2, { type: "income", amount: "100" }), tx(3, { type: "transfer", amount: "999" }), tx(4, { amount: "5", account: { name: "Dollars", currency: "USD" }, accountId: 2 })],
      accounts
    );
    expect(s.currencyTotals).toEqual({ EUR: { income: 100, expense: 30 }, USD: { income: 0, expense: 5 } });
    expect(s.isMultiCurrency).toBe(true);
    expect(s.totalIncome).toBe(100);
    expect(s.totalExpense).toBe(35);
  });

  it("lists only accounts that have transactions, with their own net", () => {
    const s = summarizeTransactions([tx(1, { amount: "30" }), tx(2, { type: "income", amount: "100" }), tx(3, { accountId: 2, amount: "5", account: { name: "Dollars", currency: "USD" } })], accounts);
    expect(s.accountBreakdown.map((r) => [r.account.name, r.income, r.expense, r.net, r.currency])).toEqual([
      ["Main", 100, 30, 70, "EUR"],
      ["Dollars", 0, 5, -5, "USD"],
    ]);
  });

  it("is empty for no transactions", () => {
    const s = summarizeTransactions([], accounts);
    expect(s.currencies).toEqual([]);
    expect(s.isMultiCurrency).toBe(false);
    expect(s.accountBreakdown).toEqual([]);
  });
});

describe("groupByDate", () => {
  it("starts a new group whenever the day changes, keeping the order", () => {
    const today = new Date().toISOString();
    const groups = groupByDate([tx(1, { date: today }), tx(2, { date: today }), tx(3, { date: "2020-03-04T12:00:00.000Z" }), tx(4, { date: today })]);
    expect(groups.map((g) => [g.label, g.items.map((t) => t.id)])).toEqual([
      ["Today", [1, 2]],
      [expect.stringContaining("March 4, 2020"), [3]],
      ["Today", [4]],
    ]);
  });
});

describe("DATE_PRESETS", () => {
  const range = (label: string, now: Date) => DATE_PRESETS.find((p) => p.label === label)!.getRange(now);
  it("works out each quick range", () => {
    const now = new Date(2026, 10, 12); // 12 Nov 2026
    expect(range("This month", now)).toEqual({ from: "2026-11-01", to: "" });
    expect(range("Last month", now)).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(range("Last 3 months", now)).toEqual({ from: "2026-09-01", to: "" });
    expect(range("This year", now)).toEqual({ from: "2026-01-01", to: "" });
  });
  it("goes back across the new year, and knows February", () => {
    expect(range("Last month", new Date(2026, 0, 15))).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(range("Last 3 months", new Date(2026, 1, 15))).toEqual({ from: "2025-12-01", to: "" });
    expect(range("Last month", new Date(2028, 2, 5))).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });
});

describe("buildCsv", () => {
  it("writes a header and quotes descriptions", () => {
    const csv = buildCsv([tx(1, { description: 'A "B", C', amount: "12.50", category: { name: "Food", color: "#000", icon: "x" } })]).split("\n");
    expect(csv[0]).toBe("Date,Description,Type,Amount,Category,Account");
    expect(csv[1]).toMatch(/,"A ""B"", C",expense,12\.50,"Food","Main"$/);
  });

  it("stops a description from running as a spreadsheet formula", () => {
    const lines = buildCsv(["=HYPERLINK(\"http://x\")", "+1", "-1", "@SUM(A1)", "\tx", "plain"].map((d, i) => tx(i, { description: d }))).split("\n");
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(lines[2]).toContain(`,"'+1",`);
    expect(lines[3]).toContain(`,"'-1",`);
    expect(lines[4]).toContain(`,"'@SUM(A1)",`);
    expect(lines[5]).toContain(`,"'\tx",`);
    expect(lines[6]).toContain(`,"plain",`);
  });
});
