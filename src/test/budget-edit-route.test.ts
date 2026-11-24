// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ updated: [] as unknown[], set: null as unknown, authed: true }));

vi.mock("@/lib/api", () => ({
  requireAuth: async () =>
    h.authed ? { session: {}, userId: 1, error: null } : { session: null, userId: null, error: new Response("{}", { status: 401 }) },
  applyRateLimit: () => null,
  validateOrigin: () => true,
}));
vi.mock("@/lib/db", () => {
  const chain = (value: () => unknown) => {
    const c: Record<string, unknown> = {};
    c.set = (v: unknown) => ((h.set = v), c);
    for (const m of ["where", "returning"]) c[m] = () => c;
    c.then = (resolve: (v: unknown) => unknown) => resolve(value());
    return c;
  };
  return { db: { update: () => chain(() => h.updated) } };
});

import { PATCH } from "@/app/api/budgets/[id]/route";

const patch = (body: unknown, id = "5") =>
  PATCH(new NextRequest(`http://localhost/api/budgets/${id}`, { method: "PATCH", body: typeof body === "string" ? body : JSON.stringify(body) }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  h.updated = [{ id: 5, amount: "450.00", categoryId: 2, month: 11, year: 2026 }];
  h.set = null;
  h.authed = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("PATCH /api/budgets/[id]", () => {
  it("changes only the amount", async () => {
    const res = await patch({ amount: 450, categoryId: 9, month: 1 });
    expect(res.status).toBe(200);
    expect(h.set).toEqual({ amount: "450" }); // category and month in the body are ignored
  });

  it("returns 404 when the budget isn't the user's or doesn't exist", async () => {
    h.updated = [];
    expect((await patch({ amount: 450 })).status).toBe(404);
  });

  it("rejects zero, negative, fractions of a cent, and missing amounts", async () => {
    for (const body of [{ amount: 0 }, { amount: -5 }, { amount: 10.001 }, {}, { amount: "abc" }]) {
      expect((await patch(body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("rejects a body that isn't JSON, and a malformed id", async () => {
    expect((await patch("not json")).status).toBe(400);
    expect((await patch({ amount: 5 }, "5abc")).status).toBe(400);
  });

  it("requires a signed-in user", async () => {
    h.authed = false;
    expect((await patch({ amount: 450 })).status).toBe(401);
  });
});
