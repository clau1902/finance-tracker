// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { previousPeriod } from "@/lib/budget-months";

const h = vi.hoisted(() => ({
  sourceRows: [] as unknown[],
  insertedRows: [] as unknown[],
  insertedValues: undefined as unknown,
  dbCalls: 0,
}));

vi.mock("@/lib/api", () => ({
  requireAuth: async () => ({ session: {}, userId: 7, error: null }),
  applyRateLimit: () => null,
  validateOrigin: () => true,
}));
vi.mock("@/lib/db", () => {
  const chain = (value: () => unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ["from", "where", "onConflictDoNothing", "returning"]) c[m] = () => c;
    c.then = (resolve: (v: unknown) => unknown) => resolve(value());
    return c;
  };
  return {
    db: {
      select: () => (h.dbCalls++, chain(() => h.sourceRows)),
      insert: () => ({
        values: (v: unknown) => {
          h.dbCalls++;
          h.insertedValues = v;
          return chain(() => h.insertedRows);
        },
      }),
    },
  };
});

import { POST } from "@/app/api/budgets/copy/route";

const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/budgets/copy", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  h.sourceRows = [];
  h.insertedRows = [];
  h.insertedValues = undefined;
  h.dbCalls = 0;
});

describe("previousPeriod", () => {
  it("goes back one month", () => {
    expect(previousPeriod({ month: 5, year: 2026 })).toEqual({ month: 4, year: 2026 });
  });
  it("rolls January back to December of the previous year", () => {
    expect(previousPeriod({ month: 1, year: 2026 })).toEqual({ month: 12, year: 2025 });
  });
});

describe("POST /api/budgets/copy", () => {
  it("copies last month's budgets into the target month", async () => {
    h.sourceRows = [
      { categoryId: 1, amount: "300.00" },
      { categoryId: 2, amount: "80.00" },
    ];
    h.insertedRows = [{ id: 10 }, { id: 11 }];

    const res = await post({ month: 3, year: 2026 });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ copied: 2, skipped: 0, sourceCount: 2, source: { month: 2, year: 2026 } });
    expect(h.insertedValues).toEqual([
      { userId: 7, categoryId: 1, amount: "300.00", month: 3, year: 2026 },
      { userId: 7, categoryId: 2, amount: "80.00", month: 3, year: 2026 },
    ]);
  });

  it("reports budgets that already existed instead of overwriting them", async () => {
    h.sourceRows = [
      { categoryId: 1, amount: "300.00" },
      { categoryId: 2, amount: "80.00" },
    ];
    h.insertedRows = [{ id: 10 }]; // the other one conflicted and was skipped

    const body = await (await post({ month: 3, year: 2026 })).json();

    expect(body).toMatchObject({ copied: 1, skipped: 1, sourceCount: 2 });
  });

  it("copying twice changes nothing the second time", async () => {
    h.sourceRows = [{ categoryId: 1, amount: "300.00" }];
    h.insertedRows = []; // everything conflicted

    const body = await (await post({ month: 3, year: 2026 })).json();

    expect(body).toMatchObject({ copied: 0, skipped: 1, sourceCount: 1 });
  });

  it("does not insert anything when last month has no budgets", async () => {
    const res = await post({ month: 3, year: 2026 });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ copied: 0, sourceCount: 0 });
    expect(h.insertedValues).toBeUndefined();
  });

  it("copies December into January of the next year", async () => {
    h.sourceRows = [{ categoryId: 1, amount: "50.00" }];
    h.insertedRows = [{ id: 1 }];

    const body = await (await post({ month: 1, year: 2027 })).json();

    expect(body.source).toEqual({ month: 12, year: 2026 });
    expect(h.insertedValues).toEqual([{ userId: 7, categoryId: 1, amount: "50.00", month: 1, year: 2027 }]);
  });

  it.each([
    ["missing body", undefined],
    ["month 0", { month: 0, year: 2026 }],
    ["month 13", { month: 13, year: 2026 }],
    ["fractional month", { month: 1.5, year: 2026 }],
    ["string month", { month: "3", year: 2026 }],
    ["year out of range", { month: 3, year: 1999 }],
  ])("returns 400 for %s before touching the database", async (_name, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(h.dbCalls).toBe(0);
  });
});
