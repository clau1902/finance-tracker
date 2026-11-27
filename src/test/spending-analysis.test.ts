// @vitest-environment node
import { describe, it, expect } from "vitest";
import { byCategory, comparisonPeriods, compareSpending, summarize, toMain, type SpendRow } from "@/lib/spending-analysis";
import { listUpcoming } from "@/lib/upcoming-bills";
import type { RecurringPayment } from "@/lib/recurring";

const row = (date: string, amount: number, over: Partial<SpendRow> = {}): SpendRow => ({
  date: new Date(`${date}T00:00:00Z`),
  amount,
  currency: "EUR",
  category: "Groceries",
  description: "MERCADONA VALENCIA",
  ...over,
});

describe("toMain", () => {
  it("converts other currencies before they are added together, and says so", () => {
    const { rows, notes } = toMain([row("2026-11-01", 50), row("2026-11-02", 50, { currency: "USD" })], "EUR", { USD: 1.25 });
    expect(byCategory(rows)).toEqual([{ category: "Groceries", total: 90, count: 2 }]); // not 100
    expect(notes).toEqual(["Amounts in USD were converted to EUR at today's exchange rate."]);
  });

  it("leaves out a currency with no rate instead of adding it at face value", () => {
    const { rows, notes } = toMain([row("2026-11-01", 50), row("2026-11-02", 9000, { currency: "JPY" })], "EUR", {});
    expect(summarize(rows).total).toBe(50);
    expect(notes).toEqual(["Amounts in JPY could not be converted and are not included."]);
  });

  it("has nothing to say when everything is already in the main currency", () => {
    expect(toMain([row("2026-11-01", 5)], "EUR", {}).notes).toEqual([]);
  });
});

describe("summarize", () => {
  it("counts every matching transaction, however many there are", () => {
    const rows = Array.from({ length: 130 }, (_, i) => row(`2026-0${(i % 9) + 1}-10`, 10.1));
    const result = summarize(rows);
    expect(result.count).toBe(130);
    expect(result.total).toBe(1313);
    expect(result.average).toBe(10.1);
    expect(result.byMonth).toHaveLength(9);
  });

  it("gives dates, the largest one and the merchants that matched", () => {
    const result = summarize([
      row("2026-03-05", 20, { description: "MERCADONA 4411" }),
      row("2026-01-02", 80, { description: "MERCADONA 9920" }),
      row("2026-02-01", 15, { description: "CARREFOUR MARKET" }),
    ]);
    expect(result).toMatchObject({ firstDate: "2026-01-02", lastDate: "2026-03-05", total: 115 });
    expect(result.largest).toEqual({ description: "MERCADONA 9920", amount: 80, date: "2026-01-02" });
    expect(result.merchants).toEqual([
      { name: "MERCADONA", total: 100, count: 2 },
      { name: "CARREFOUR MARKET", total: 15, count: 1 },
    ]);
  });

  it("copes with no matches", () => {
    expect(summarize([])).toMatchObject({ count: 0, total: 0, average: 0, firstDate: null, largest: null, merchants: [] });
  });
});

describe("comparisonPeriods", () => {
  const now = new Date(2026, 10, 12, 15); // 12 November

  it("cuts both months at today when the later one is still in progress", () => {
    const p = comparisonPeriods({ year: 2026, month: 11 }, { year: 2026, month: 10 }, now)!;
    expect(p.sameDaysOnly).toBe(true);
    expect(p.earlier).toMatchObject({ month: "2026-10", days: 12 });
    expect(p.earlier.to.toISOString()).toBe("2026-10-12T23:59:59.999Z");
    expect(p.later.from.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(p.later.to.toISOString()).toBe("2026-11-12T23:59:59.999Z");
  });

  it("compares whole months once both are over, in either order and across years", () => {
    const p = comparisonPeriods({ year: 2025, month: 12 }, { year: 2026, month: 2 }, now)!;
    expect(p.sameDaysOnly).toBe(false);
    expect(p.earlier).toMatchObject({ month: "2025-12", days: 31 });
    expect(p.later).toMatchObject({ month: "2026-02", days: 28 });
  });

  it("does not go past the end of a shorter month", () => {
    const p = comparisonPeriods({ year: 2026, month: 3 }, { year: 2026, month: 2 }, new Date(2026, 2, 31, 12))!;
    expect(p.earlier.days).toBe(28);
    expect(p.later.days).toBe(31);
  });

  it("refuses the same month twice or a month that has not started", () => {
    expect(comparisonPeriods({ year: 2026, month: 10 }, { year: 2026, month: 10 }, now)).toBeNull();
    expect(comparisonPeriods({ year: 2026, month: 12 }, { year: 2026, month: 11 }, now)).toBeNull();
  });
});

describe("compareSpending", () => {
  it("shows what moved, biggest change first, including things that appeared or stopped", () => {
    const earlier = [
      row("2026-10-01", 100),
      row("2026-10-02", 30, { category: "Entertainment", description: "CINEMA PARK" }),
    ];
    const later = [
      row("2026-11-01", 110),
      row("2026-11-03", 200, { category: "Travel", description: "VUELING AIRLINES 8812" }),
    ];
    const result = compareSpending(earlier, later);
    expect(result).toMatchObject({ earlierTotal: 130, laterTotal: 310, change: 180 });
    expect(result.categoryChanges.map((c) => [c.name, c.change])).toEqual([
      ["Travel", 200],
      ["Entertainment", -30],
      ["Groceries", 10],
    ]);
    expect(result.merchantChanges[0]).toMatchObject({ name: "VUELING AIRLINES", earlier: 0, later: 200, laterCount: 1 });
  });
});

describe("listUpcoming", () => {
  const payment = (name: string, nextDate: string, amount: number, over: Partial<RecurringPayment> = {}): RecurringPayment => ({
    key: name, name, type: "expense", currency: "EUR", frequency: "monthly", amount, amountVaries: false,
    categoryId: 1, categoryName: "Bills", occurrences: 4, lastDate: "2026-10-01", nextDate, status: "on-track", ...over,
  });
  const from = new Date("2026-11-12T00:00:00Z");
  const to = new Date("2026-11-30T00:00:00Z");

  it("lists bills and income in the window with converted totals", () => {
    const result = listUpcoming(
      [
        payment("Rent", "2026-11-28", 600),
        payment("Cloud", "2026-11-15", 25, { currency: "USD" }),
        payment("Salary", "2026-11-25", 2000, { type: "income" }),
        payment("Next month", "2026-12-03", 40),
      ],
      from, to, "EUR", { USD: 1.25 }
    );
    expect(result.bills.map((b) => b.name)).toEqual(["Cloud", "Rent"]);
    expect(result.billsTotal).toBe(620);
    expect(result.expectedIncomeTotal).toBe(2000);
    expect(result.notes.join(" ")).toMatch(/predictions/);
    expect(result.notes.join(" ")).toMatch(/USD were converted/);
  });

  it("repeats a weekly payment for each date and reports ones that have not appeared", () => {
    const result = listUpcoming(
      [
        payment("Cleaner", "2026-11-13", 30, { frequency: "weekly" }),
        payment("Gym", "2026-11-05", 40, { status: "late" }),
        payment("Water", "2026-11-11", 20), // due yesterday, still within its grace days
      ],
      from, to, "EUR", {}
    );
    expect(result.bills.map((b) => b.date)).toEqual(["2026-11-13", "2026-11-20", "2026-11-27"]);
    expect(result.billsTotal).toBe(90);
    expect(result.notSeenYet.map((p) => p.name)).toEqual(["Gym", "Water"]);
  });
});
