// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  authed: true,
  accounts: [] as Record<string, unknown>[],
  inserted: null as Record<string, unknown> | null,
  set: null as Record<string, unknown> | null,
  updated: [{ id: 5 }] as unknown[],
  deleted: [{ id: 5 }] as unknown[],
}));

vi.mock("@/lib/api", () => ({
  requireAuth: async () =>
    h.authed ? { session: {}, userId: 1, error: null } : { session: null, userId: null, error: new Response("{}", { status: 401 }) },
  applyRateLimit: () => null,
  validateOrigin: () => true,
}));
vi.mock("@/lib/goals-data", () => ({
  localToday: () => "2026-06-15",
  getGoals: async (_u: number, id?: number) => [{ id: id ?? 99, name: "Holiday" }],
}));
vi.mock("@/lib/db", () => {
  const chain = (rows: () => unknown) => {
    const c: Record<string, unknown> = {};
    c.from = () => c;
    c.where = () => c;
    c.set = (v: Record<string, unknown>) => ((h.set = v), c);
    c.values = (v: Record<string, unknown>) => ((h.inserted = v), c);
    c.returning = async () => rows();
    c.then = (resolve: (v: unknown) => unknown) => resolve(rows());
    return c;
  };
  return {
    db: {
      select: () => chain(() => h.accounts),
      insert: () => chain(() => [{ id: 99 }]),
      update: () => chain(() => h.updated),
      delete: () => chain(() => h.deleted),
    },
  };
});

import { GET, POST } from "@/app/api/goals/route";
import { PATCH, DELETE } from "@/app/api/goals/[id]/route";

const req = (method: string, body?: unknown) =>
  new NextRequest("http://localhost/api/goals", { method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (body: unknown) => POST(req("POST", body));
const valid = { name: "Holiday", accountId: 3, targetAmount: 3000, deadline: "2026-12-31" };

beforeEach(() => {
  h.authed = true;
  h.accounts = [{ id: 3, type: "savings", balance: "1250.50", currency: "EUR" }];
  h.inserted = null;
  h.set = null;
  h.updated = [{ id: 5 }];
  h.deleted = [{ id: 5 }];
});

describe("POST /api/goals", () => {
  it("creates a goal that starts counting from the account's current balance", async () => {
    const res = await post(valid);
    expect(res.status).toBe(201);
    expect(h.inserted).toMatchObject({ userId: 1, accountId: 3, name: "Holiday", targetAmount: "3000", startingBalance: "1250.50", deadline: "2026-12-31" });
  });

  it("can count the money already in the account", async () => {
    await post({ ...valid, countExisting: true });
    expect(h.inserted?.startingBalance).toBe("0");
  });

  it("allows no deadline", async () => {
    await post({ ...valid, deadline: undefined });
    expect(h.inserted?.deadline).toBeNull();
  });

  it("rejects bad input without writing", async () => {
    const bad = [
      { ...valid, name: "   " },
      { ...valid, targetAmount: 0 },
      { ...valid, targetAmount: -5 },
      { ...valid, targetAmount: 10.999 },
      { ...valid, accountId: "3" },
      { ...valid, deadline: "31/12/2026" },
      { ...valid, deadline: "2026-02-30" },
      { name: "x" },
      "not json",
    ];
    for (const body of bad) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(h.inserted).toBeNull();
  });

  it("rejects a deadline in the past but allows today", async () => {
    expect((await post({ ...valid, deadline: "2026-06-14" })).status).toBe(400);
    expect(h.inserted).toBeNull();
    expect((await post({ ...valid, deadline: "2026-06-15" })).status).toBe(201);
  });

  it("404s for an account that is not the user's, and does not write", async () => {
    h.accounts = [];
    expect((await post(valid)).status).toBe(404);
    expect(h.inserted).toBeNull();
  });

  it("does not accept a credit account", async () => {
    h.accounts = [{ id: 3, type: "credit", balance: "-100", currency: "EUR" }];
    expect((await post(valid)).status).toBe(400);
    expect(h.inserted).toBeNull();
  });

  it("requires a signed-in user", async () => {
    h.authed = false;
    expect((await post(valid)).status).toBe(401);
    expect((await GET()).status).toBe(401);
  });
});

describe("GET /api/goals", () => {
  it("returns the goals", async () => {
    expect(await (await GET()).json()).toEqual({ goals: [{ id: 99, name: "Holiday" }] });
  });
});

describe("PATCH /api/goals/[id]", () => {
  const patch = (id: string, body: unknown) => PATCH(req("PATCH", body), ctx(id));

  it("changes the name, target and deadline, and clears the deadline with null", async () => {
    expect((await patch("5", { name: "Trip", targetAmount: 2500 })).status).toBe(200);
    expect(h.set).toEqual({ name: "Trip", targetAmount: "2500" });
    await patch("5", { deadline: null });
    expect(h.set).toEqual({ deadline: null });
  });

  it("cannot change the account", async () => {
    await patch("5", { name: "Trip", accountId: 9, startingBalance: "0" });
    expect(h.set).toEqual({ name: "Trip" });
  });

  it("rejects empty, malformed and past-deadline changes", async () => {
    for (const body of [{}, { targetAmount: 0 }, { name: "" }, { deadline: "soon" }, { deadline: "2026-01-01" }, "nope"]) {
      expect((await patch("5", body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(h.set).toBeNull();
  });

  it("rejects a bad id and 404s when the goal is not the user's", async () => {
    expect((await patch("abc", { name: "x" })).status).toBe(400);
    h.updated = [];
    expect((await patch("5", { name: "x" })).status).toBe(404);
  });
});

describe("DELETE /api/goals/[id]", () => {
  it("deletes, 404s for someone else's goal, and checks the id", async () => {
    expect((await DELETE(req("DELETE"), ctx("5"))).status).toBe(200);
    h.deleted = [];
    expect((await DELETE(req("DELETE"), ctx("5"))).status).toBe(404);
    expect((await DELETE(req("DELETE"), ctx("0x"))).status).toBe(400);
  });

  it("requires a signed-in user", async () => {
    h.authed = false;
    expect((await DELETE(req("DELETE"), ctx("5"))).status).toBe(401);
  });
});
