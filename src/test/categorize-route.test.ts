// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  authed: true,
  origin: true,
  category: [] as unknown[],
  remembered: [] as unknown[],
  updated: 3,
}));

vi.mock("@/lib/api", () => ({
  requireAuth: async () =>
    h.authed ? { session: {}, userId: 1, error: null } : { session: null, userId: null, error: new Response("{}", { status: 401 }) },
  applyRateLimit: () => null,
  validateOrigin: () => h.origin,
}));
vi.mock("@/lib/db", () => {
  const chain = (value: () => unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ["from", "where"]) c[m] = () => c;
    c.then = (resolve: (v: unknown) => unknown) => resolve(value());
    return c;
  };
  const tx = { select: () => chain(() => h.category) };
  return { db: { transaction: async (fn: (t: unknown) => unknown) => fn(tx) } };
});
vi.mock("@/lib/bank-import", () => ({
  rememberMerchantCategory: async (_tx: unknown, args: unknown) => (h.remembered.push(args), h.updated),
}));

import { POST } from "@/app/api/transactions/categorize/route";

const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/transactions/categorize", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  h.authed = true;
  h.origin = true;
  h.category = [{ id: 5, name: "Groceries", type: "expense" }];
  h.remembered = [];
  h.updated = 3;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/transactions/categorize", () => {
  it("files the merchant's expenses under the category for this user", async () => {
    const res = await post({ merchant: "MERCADONA VALENCIA 0123", categoryId: 5 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updated: 3 });
    expect(h.remembered).toEqual([{ userId: 1, label: "MERCADONA VALENCIA 0123", categoryId: 5, type: "expense", expectedDisplayKey: "mercadona valencia" }]);
  });

  it("refuses other origins and signed-out users", async () => {
    h.origin = false;
    expect((await post({ merchant: "X", categoryId: 5 })).status).toBe(403);
    h.origin = true;
    h.authed = false;
    expect((await post({ merchant: "X", categoryId: 5 })).status).toBe(401);
    expect(h.remembered).toEqual([]);
  });

  it("rejects bad input", async () => {
    for (const body of [{}, { merchant: "", categoryId: 5 }, { merchant: "X", categoryId: "5" }, { merchant: "X", categoryId: -1 }, "not json"]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("says 404 for a category that is not the user's", async () => {
    h.category = [];
    expect((await post({ merchant: "X", categoryId: 99 })).status).toBe(404);
    expect(h.remembered).toEqual([]);
  });

  it("does not file under Uncategorized or an income category", async () => {
    h.category = [{ id: 6, name: "Uncategorized", type: "expense" }];
    expect((await post({ merchant: "X", categoryId: 6 })).status).toBe(400);
    h.category = [{ id: 7, name: "Salary", type: "income" }];
    expect((await post({ merchant: "X", categoryId: 7 })).status).toBe(400);
    expect(h.remembered).toEqual([]);
  });
});

it("explains a stale confirmation", async () => {
  h.updated = 0;
  const response = await post({ merchant: "Example Shop", categoryId: 5 });
  expect(response.status).toBe(409);
  expect((await response.json()).error).toContain("no matching uncategorized expenses");
});
