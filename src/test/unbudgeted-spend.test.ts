// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ captured: null as null | { sql: string; params: unknown[] }, total: "12.50" as string | null }));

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
            resolve([{ total: h.total }]);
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
  h.total = "12.50";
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
    h.total = null;
    expect(await getUnbudgetedSpend(1, 11, 2026, [10])).toBe(0);
  });
});
