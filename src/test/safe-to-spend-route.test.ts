// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({
  rows: [] as unknown[],
  unbudgeted: 0,
  unbudgetedArgs: null as unknown[] | null,
  authed: true,
  recurring: [] as unknown[],
  rates: {} as Record<string, number>,
}));

vi.mock("@/lib/user-currency", () => ({ getUserCurrency: async () => "EUR" }));
vi.mock("@/lib/fx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fx")>();
  return { ...actual, getExchangeRates: async () => h.rates };
});

vi.mock("@/lib/api", () => ({
  requireAuth: async () =>
    h.authed
      ? { session: {}, userId: 7, error: null }
      : { session: null, userId: null, error: new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }) },
  applyRateLimit: () => null,
}));
vi.mock("@/lib/budget-spend", () => ({
  getBudgetsWithSpent: async () => h.rows,
  getUnbudgetedSpend: async (...args: unknown[]) => ((h.unbudgetedArgs = args), h.unbudgeted),
}));

vi.mock("@/lib/recurring-data", () => ({ getRecurringPayments: async () => h.recurring }));

import { GET } from "@/app/api/budgets/safe-to-spend/route";

beforeEach(() => {
  h.authed = true;
  h.unbudgeted = 0;
  h.unbudgetedArgs = null;
  h.recurring = [];
  h.rates = {};
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 23, 12));
});
afterEach(() => vi.useRealTimers());

describe("GET /api/budgets/safe-to-spend", () => {
  it("turns this month's budgets into a per-day allowance", async () => {
    h.rows = [
      { id: 1, categoryId: 10, amount: "400.00", spent: 100 },
      { id: 2, categoryId: 20, amount: "100.00", spent: 140 },
    ];
    h.unbudgeted = 33.3;

    const body = await (await GET()).json();

    expect(body).toMatchObject({ month: 11, year: 2026, hasBudgets: true, leftToSpend: 300, overBy: 40, daysLeft: 8, perDay: 37.5, unbudgetedSpent: 33.3 });
  });

  it("asks for unbudgeted spending using the categories that do have a budget", async () => {
    h.rows = [
      { id: 1, categoryId: 10, amount: "50", spent: 0 },
      { id: 2, categoryId: 20, amount: "50", spent: 0 },
    ];
    await GET();
    expect(h.unbudgetedArgs).toEqual([7, 11, 2026, [10, 20]]);
  });

  it("reports no budgets when there are none", async () => {
    h.rows = [];
    expect(await (await GET()).json()).toMatchObject({ hasBudgets: false, leftToSpend: 0 });
  });

  it("sets aside recurring bills due before month end, but not ones already paid or next month", async () => {
    h.rows = [{ id: 1, categoryId: 10, amount: "1000.00", spent: 200 }];
    const bill = (name: string, nextDate: string, amount: number, over: object = {}) => ({
      key: name, name, type: "expense", currency: "EUR", frequency: "monthly", amount, amountVaries: false,
      categoryId: 10, categoryName: "Rent", occurrences: 4, lastDate: "2026-10-01", nextDate, status: "on-track", ...over,
    });
    h.recurring = [
      bill("Rent", "2026-11-28", 500), // due in 5 days, counts
      bill("Gym", "2026-12-02", 40), // next month, ignored
      bill("Old", "2026-11-05", 99, { status: "late" }), // overdue, not predicted
      bill("Salary", "2026-11-25", 3000, { type: "income" }), // income, ignored
    ];

    const body = await (await GET()).json();

    expect(body.reservedForBills).toBe(500);
    expect(body.leftToSpend).toBe(300); // 800 of room minus the 500 rent
    expect(body.perDay).toBe(37.5);
  });

  it("returns the user's main currency", async () => {
    h.rows = [];
    expect((await (await GET()).json()).currency).toBe("EUR");
  });

  it("converts a bill in another currency, and skips one whose rate is unavailable", async () => {
    h.rows = [{ id: 1, categoryId: 10, amount: "1000.00", spent: 0 }];
    const bill = (name: string, currency: string, amount: number) => ({
      key: name, name, type: "expense", currency, frequency: "monthly", amount, amountVaries: false,
      categoryId: 10, categoryName: "Rent", occurrences: 4, lastDate: "2026-10-28", nextDate: "2026-11-28", status: "on-track",
    });
    h.recurring = [bill("Cloud", "USD", 110), bill("Mystery", "JPY", 99999)];
    h.rates = { EUR: 1, USD: 1.1 }; // no JPY rate

    const body = await (await GET()).json();

    expect(body.reservedForBills).toBe(100); // 110 USD = 100 EUR; the JPY bill is not guessed
  });

  it("requires a signed-in user", async () => {
    h.authed = false;
    expect((await GET()).status).toBe(401);
  });
});
