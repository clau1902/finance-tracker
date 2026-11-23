// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({
  rows: [] as unknown[],
  unbudgeted: 0,
  unbudgetedArgs: null as unknown[] | null,
  authed: true,
}));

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

import { GET } from "@/app/api/budgets/safe-to-spend/route";

beforeEach(() => {
  h.authed = true;
  h.unbudgeted = 0;
  h.unbudgetedArgs = null;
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

  it("requires a signed-in user", async () => {
    h.authed = false;
    expect((await GET()).status).toBe(401);
  });
});
