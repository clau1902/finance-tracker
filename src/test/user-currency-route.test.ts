// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ current: "EUR", set: null as unknown, authed: true }));

vi.mock("@/lib/api", () => ({
  requireAuth: async () =>
    h.authed ? { session: {}, userId: 1, error: null } : { session: null, userId: null, error: new Response("{}", { status: 401 }) },
  applyRateLimit: () => null,
  validateOrigin: () => true,
}));
vi.mock("@/lib/user-currency", () => ({ getUserCurrency: async () => h.current }));
vi.mock("@/lib/db", () => {
  const c: Record<string, unknown> = {};
  c.set = (v: unknown) => ((h.set = v), c);
  c.where = () => c;
  c.then = (resolve: (v: unknown) => unknown) => resolve([]);
  return { db: { update: () => c } };
});

import { GET, PATCH } from "@/app/api/user/currency/route";

const patch = (body: unknown) =>
  PATCH(new NextRequest("http://localhost/api/user/currency", { method: "PATCH", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  h.current = "EUR";
  h.set = null;
  h.authed = true;
});

describe("/api/user/currency", () => {
  it("returns the main currency", async () => {
    expect(await (await GET()).json()).toEqual({ currency: "EUR" });
  });

  it("changes it to a supported currency", async () => {
    const res = await patch({ currency: "GBP" });
    expect(res.status).toBe(200);
    expect(h.set).toEqual({ currency: "GBP" });
  });

  it("rejects unsupported, malformed and missing values without writing", async () => {
    for (const body of [{ currency: "XXX" }, { currency: "eur" }, { currency: 5 }, {}, "not json"]) {
      expect((await patch(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(h.set).toBeNull();
  });

  it("requires a signed-in user", async () => {
    h.authed = false;
    expect((await GET()).status).toBe(401);
    expect((await patch({ currency: "GBP" })).status).toBe(401);
  });
});
