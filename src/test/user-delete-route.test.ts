// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  authed: true,
  user: { password: "hashed-secret" } as { password: string } | undefined,
  deleted: false,
  order: [] as string[],
  revoke: vi.fn(),
  limited: false,
}));

vi.mock("@/lib/api", () => ({
  requireAuth: async () =>
    h.authed ? { session: {}, userId: 7, error: null } : { session: null, userId: null, error: new Response("{}", { status: 401 }) },
  applyRateLimit: () => (h.limited ? new Response("{}", { status: 429 }) : null),
  validateOrigin: () => true,
}));
vi.mock("bcryptjs", () => ({ default: { compare: async (plain: string, hash: string) => hash === `hashed-${plain}` } }));
vi.mock("@/lib/bank-revoke", () => ({
  revokeUserBankAccess: async (id: number) => {
    h.order.push("revoke");
    return h.revoke(id);
  },
}));
vi.mock("@/lib/db", () => {
  const select = () => {
    const c: Record<string, unknown> = {};
    c.from = () => c;
    c.where = () => c;
    c.then = (resolve: (v: unknown) => unknown) => resolve(h.user ? [h.user] : []);
    return c;
  };
  const del = () => ({
    where: async () => {
      h.order.push("delete");
      h.deleted = true;
    },
  });
  return { db: { select, delete: del } };
});

import { DELETE } from "@/app/api/user/route";

const call = (body: unknown) =>
  DELETE(new NextRequest("http://localhost/api/user", { method: "DELETE", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  h.authed = true;
  h.user = { password: "hashed-secret" };
  h.deleted = false;
  h.order = [];
  h.limited = false;
  h.revoke.mockReset();
  h.revoke.mockReturnValue({ revoked: 0, failed: 0 });
});

describe("DELETE /api/user", () => {
  it("deletes the account after cancelling bank access, when the password is right", async () => {
    h.revoke.mockReturnValue({ revoked: 2, failed: 1 });
    const res = await call({ password: "secret" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, bankConnectionsCancelled: 2, bankConnectionsNotCancelled: 1 });
    expect(h.revoke).toHaveBeenCalledWith(7);
    expect(h.order).toEqual(["revoke", "delete"]);
  });

  it("does nothing, and does not touch the bank, when the password is wrong", async () => {
    const res = await call({ password: "nope" });
    expect(res.status).toBe(403);
    expect(h.deleted).toBe(false);
    expect(h.revoke).not.toHaveBeenCalled();
  });

  it("needs a password", async () => {
    for (const body of [{}, { password: "" }, { password: 5 }, "not json"]) {
      expect((await call(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(h.deleted).toBe(false);
  });

  it("requires a signed-in user", async () => {
    h.authed = false;
    expect((await call({ password: "secret" })).status).toBe(401);
    expect(h.deleted).toBe(false);
  });

  it("is rate limited", async () => {
    h.limited = true;
    expect((await call({ password: "secret" })).status).toBe(429);
    expect(h.deleted).toBe(false);
  });

  it("404s when the user no longer exists", async () => {
    h.user = undefined;
    expect((await call({ password: "secret" })).status).toBe(404);
  });
});
