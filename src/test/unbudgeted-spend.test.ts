// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  captured: null as null | { sql: string; params: unknown[] },
  rows: [{ categoryId: null, currency: "EUR", total: "12.50" }] as { categoryId: number | null; currency: string; total: string | null }[],
  rates: {} as Record<string, number>,
}));

vi.mock("@/lib/user-currency", () => ({ getUserCurrency: async () => "EUR" }));
vi.mock("@/lib/fx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fx")>();
  return { ...actual, getExchangeRates: async () => h.rates };
});

// Real drizzle SQL generation, no database: awaiting the query records its SQL.
vi.mock("@/lib/db", async () => {
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const schema = await import("@/lib/schema");
  const real = drizzle.mock({ schema });
  type Builder = { toSQL(): { sql: string; params: unknown[] } } & Record<string, unknown>;
  const wrap = (qb: Builder): Builder =>
    new Proxy(qb, {
      get(target, prop) {
        if (prop === "then") {
          return (resolve: (v: unknown) => unknown) => {
            h.captured = target.toSQL();
            resolve(h.rows);
          };
        }
        const v = (target as Record<string | symbol, unknown>)[prop];
        return typeof v === "function"
          ? (...a: unknown[]) => {
              const r = (v as (...x: unknown[]) => Builder).apply(target, a);
              return r && typeof r.toSQL === "function" ? wrap(r) : r;
            }
          : v;
      },
    });
  return { db: { select: (...a: unknown[]) => wrap((real.select as unknown as (...x: unknown[]) => Builder)(...a)) } };
});

import { getUnbudgetedSpend } from "@/lib/budget-spend";

beforeEach(() => {
  h.captured = null;
  h.rows = [{ categoryId: null, currency: "EUR", total: "12.50" }];
  h.rates = {};
});

describe("getUnbudgetedSpend", () => {
  it("counts uncategorized spending: NOT IN alone would drop NULL categories", async () => {
    await getUnbudgetedSpend(1, 11, 2026, [10, 20]);
    expect(h.captured!.sql).toMatch(/"category_id" is null/i);
    expect(h.captured!.sql).toMatch(/not "transactions"\."category_id" in/i);
  });

  it("with no budgets, every expense is unbudgeted (no category filter at all)", async () => {
    await getUnbudgetedSpend(1, 11, 2026, []);
    expect(h.captured!.sql).not.toMatch(/category_id" is null/i);
    expect(h.captured!.sql).not.toMatch(/ in \(/i);
  });

  it("only looks at expenses inside the month, in UTC", async () => {
    await getUnbudgetedSpend(1, 11, 2026, [10]);
    expect(h.captured!.params).toContain("expense");
    const dates = h.captured!.params.filter((p) => typeof p === "string" && /^\d{4}-\d{2}-\d{2}T/.test(p));
    expect(dates).toEqual(["2026-11-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z"]);
  });

  it("returns a number, and 0 when there is nothing", async () => {
    expect(await getUnbudgetedSpend(1, 11, 2026, [10])).toBe(12.5);
    h.rows = [];
    expect(await getUnbudgetedSpend(1, 11, 2026, [10])).toBe(0);
  });

  it("adds up several currencies in the main one", async () => {
    h.rates = { EUR: 1, USD: 1.25 };
    h.rows = [
      { categoryId: null, currency: "EUR", total: "10" },
      { categoryId: 7, currency: "USD", total: "25" }, // = 20 EUR
    ];
    expect(await getUnbudgetedSpend(1, 11, 2026, [10])).toBe(30);
  });

  it("groups by the account's currency", async () => {
    await getUnbudgetedSpend(1, 11, 2026, [10]);
    expect(h.captured!.sql).toMatch(/"accounts"\."currency"/);
    expect(h.captured!.sql).toMatch(/group by .*"currency"/i);
  });
});
