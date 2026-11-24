// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock("@/lib/api", () => ({
  requireAuth: async () => ({ session: {}, userId: 1, error: null }),
  applyRateLimit: () => null,
}));
vi.mock("@/lib/user-currency", () => ({ getUserCurrency: async () => "EUR" }));
vi.mock("@/lib/budget-spend", () => ({ getBudgetsWithSpent: async () => h.rows }));

import { GET } from "@/app/api/budgets/alerts/route";

const budget = (id: number, name: string, amount: string, spent: number) => ({
  id,
  amount,
  spent,
  category: { name },
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 2, 20, 12)); // 20 March 2026, midday
});
afterEach(() => vi.useRealTimers());

describe("GET /api/budgets/alerts", () => {
  it("returns only budgets that need attention, most urgent first", async () => {
    h.rows = [
      budget(1, "Calm", "1000.00", 100), // ok
      budget(2, "Near", "100.00", 85), // warning
      budget(3, "Blown", "100.00", 140), // over
      budget(4, "Fast", "300.00", 220), // 73% used on day 20 of 31 -> projects to ~341, over
    ];

    const body = await (await GET()).json();

    expect(body).toMatchObject({ month: 3, year: 2026 });
    expect(body.alerts.map((a: { category: string; level: string }) => [a.category, a.level])).toEqual([
      ["Blown", "over"],
      ["Near", "warning"],
      ["Fast", "projected_over"],
    ]);
  });

  it("says which currency the amounts are in", async () => {
    h.rows = [];
    expect((await (await GET()).json()).currency).toBe("EUR");
  });

  it("includes the numbers the toast needs", async () => {
    h.rows = [budget(3, "Blown", "100.00", 140)];

    const [alert] = (await (await GET()).json()).alerts;

    expect(alert).toMatchObject({ budgetId: 3, category: "Blown", limit: 100, spent: 140, pct: 140, level: "over" });
  });

  it("returns an empty list when everything is fine", async () => {
    h.rows = [budget(1, "Calm", "1000.00", 100)];
    expect((await (await GET()).json()).alerts).toEqual([]);
  });

  it("returns an empty list when there are no budgets", async () => {
    h.rows = [];
    expect((await (await GET()).json()).alerts).toEqual([]);
  });
});
