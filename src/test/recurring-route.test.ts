// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ items: [] as unknown[], authed: true }));
vi.mock("@/lib/api", () => ({
  requireAuth: async () =>
    h.authed
      ? { session: {}, userId: 3, error: null }
      : { session: null, userId: null, error: new Response("{}", { status: 401 }) },
  applyRateLimit: () => null,
}));
vi.mock("@/lib/recurring-data", () => ({ getRecurringPayments: async () => h.items }));

import { GET } from "@/app/api/recurring/route";

const item = (over: object) => ({
  key: "k", name: "x", type: "expense", currency: "EUR", frequency: "monthly", amount: 10, amountVaries: false,
  categoryId: 1, categoryName: null, occurrences: 3, lastDate: "2026-11-01", nextDate: "2026-12-01", status: "on-track", ...over,
});

beforeEach(() => {
  h.authed = true;
  h.items = [];
});

describe("GET /api/recurring", () => {
  it("returns the items and monthly totals per currency, converting weekly and biweekly to monthly", async () => {
    h.items = [
      item({ name: "Rent", amount: 900 }),
      item({ name: "Gym", amount: 10, frequency: "weekly" }), // 43.33 a month
      item({ name: "Hosting", amount: 10, currency: "USD" }),
      item({ name: "Salary", type: "income", amount: 2400 }),
    ];
    const body = await (await GET()).json();
    expect(body.items).toHaveLength(4);
    expect(body.monthlyExpenses).toEqual({ EUR: 943.33, USD: 10 });
    expect(body.monthlyIncome).toEqual({ EUR: 2400 });
  });

  it("returns empty totals when nothing recurs", async () => {
    expect(await (await GET()).json()).toEqual({ items: [], monthlyExpenses: {}, monthlyIncome: {} });
  });

  it("requires a signed-in user", async () => {
    h.authed = false;
    expect((await GET()).status).toBe(401);
  });
});
