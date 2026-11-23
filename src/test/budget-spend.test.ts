// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  budgetRows: [] as unknown[],
  totals: [] as unknown[],
  selectCalls: 0,
  findManyCalls: 0,
}));

vi.mock("@/lib/db", () => {
  const chain = (value: () => unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ["from", "where", "groupBy"]) c[m] = () => c;
    c.then = (resolve: (v: unknown) => unknown) => resolve(value());
    return c;
  };
  return {
    db: {
      query: { budgets: { findMany: async () => (h.findManyCalls++, h.budgetRows) } },
      select: () => (h.selectCalls++, chain(() => h.totals)),
    },
  };
});

import { getBudgetsWithSpent } from "@/lib/budget-spend";

beforeEach(() => {
  h.budgetRows = [];
  h.totals = [];
  h.selectCalls = 0;
  h.findManyCalls = 0;
});

describe("getBudgetsWithSpent", () => {
  it("attaches spending per category, with 0 for categories nothing was spent in", async () => {
    h.budgetRows = [
      { id: 1, categoryId: 10, amount: "300.00", category: { name: "Groceries" } },
      { id: 2, categoryId: 20, amount: "80.00", category: { name: "Dining Out" } },
    ];
    h.totals = [{ categoryId: 10, total: "123.45" }];

    const rows = await getBudgetsWithSpent(1, 3, 2026);

    expect(rows.map((r) => [r.id, r.spent])).toEqual([[1, 123.45], [2, 0]]);
  });

  it("keeps the budget fields and category the page needs", async () => {
    h.budgetRows = [{ id: 1, categoryId: 10, amount: "300.00", month: 3, year: 2026, category: { name: "Groceries" } }];
    h.totals = [{ categoryId: 10, total: "5" }];

    const [row] = await getBudgetsWithSpent(1, 3, 2026);

    expect(row).toMatchObject({ id: 1, amount: "300.00", month: 3, year: 2026, category: { name: "Groceries" }, spent: 5 });
  });

  it("uses one spending query however many budgets there are (no N+1)", async () => {
    h.budgetRows = Array.from({ length: 12 }, (_, i) => ({ id: i, categoryId: i, amount: "10", category: {} }));

    await getBudgetsWithSpent(1, 3, 2026);

    expect(h.selectCalls).toBe(1);
  });

  it("does not query spending when there are no budgets", async () => {
    await expect(getBudgetsWithSpent(1, 3, 2026)).resolves.toEqual([]);
    expect(h.selectCalls).toBe(0);
  });
});
