// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({ selects: [] as unknown[][], inserted: 0 }));

vi.mock("@/lib/api", () => ({
  requireAuth: async () => ({ session: {}, userId: 1, error: null }),
  validateOrigin: () => true,
  applyRateLimit: () => null,
}));

vi.mock("@/lib/db", () => {
  const thenable = (value: () => unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ["from", "where", "set", "values", "limit", "returning", "innerJoin", "leftJoin", "orderBy", "offset"]) c[m] = () => c;
    c.then = (resolve: (v: unknown) => unknown) => resolve(value());
    return c;
  };
  const tx = {
    insert: () => ({ values: () => (state.inserted++, thenable(() => [{ id: 1 }])) }),
    update: () => thenable(() => []),
  };
  return {
    db: {
      select: () => thenable(() => state.selects.shift() ?? []),
      transaction: async (cb: (t: typeof tx) => unknown) => cb(tx),
    },
  };
});

import { POST } from "@/app/api/transactions/route";

const post = (body: Record<string, unknown>) =>
  POST(new NextRequest("http://localhost/api/transactions", { method: "POST", body: JSON.stringify(body) }));
const base = { description: "Lunch", amount: 12.5, type: "expense", accountId: 8, categoryId: 4, date: "2026-11-23" };
const account = { id: 8, userId: 1, externalAccountId: null, balance: "100" };

beforeEach(() => {
  state.selects = [];
  state.inserted = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/transactions: category type", () => {
  it("rejects an income category on an expense and stores nothing", async () => {
    state.selects = [[account], [{ id: 4, name: "Salary", type: "income" }]];
    const res = await post(base);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('"Salary" is an income category and cannot be used on an expense transaction');
    expect(state.inserted).toBe(0);
  });

  it("accepts a matching category", async () => {
    state.selects = [[account], [{ id: 4, name: "Dining Out", type: "expense" }]];
    expect((await post(base)).status).toBe(201);
    expect(state.inserted).toBe(1);
  });

  it("rejects fractions of a cent before touching the database", async () => {
    const res = await post({ ...base, amount: 0.005 });
    expect(res.status).toBe(400);
    expect(state.inserted).toBe(0);
  });
});
