// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  ops: [] as string[],
  exists: true,
  budgetsDeleted: 2,
  failAt: null as string | null,
  direct: 0,
  rolledBack: false,
}));

vi.mock("@/lib/api", () => ({
  requireAuth: async () => ({ session: {}, userId: 1, error: null }),
  validateOrigin: () => true,
}));

vi.mock("@/lib/db", () => {
  const step = (name: string, result: () => unknown) => {
    h.ops.push(name);
    if (h.failAt === name) throw new Error(`boom at ${name}`);
    const c: Record<string, unknown> = {};
    for (const m of ["from", "where", "set", "returning"]) c[m] = () => c;
    c.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      try { return resolve(result()); } catch (e) { return reject(e); }
    };
    return c;
  };
  const tx = {
    select: () => step("select", () => (h.exists ? [{ id: 5 }] : [])),
    // The first delete in the transaction is the budgets, the second the category.
    delete: () => {
      return step(h.ops.filter((o) => o.startsWith("delete")).length === 0 ? "delete-budgets" : "delete-category", () =>
        Array.from({ length: h.budgetsDeleted }, (_, i) => ({ id: i }))
      );
    },
    update: () => step("uncategorize", () => []),
  };
  const direct = () => { h.direct++; throw new Error("used db outside the transaction"); };
  return {
    db: {
      select: direct, update: direct, delete: direct,
      transaction: async (fn: (t: typeof tx) => Promise<unknown>) => {
        try { return await fn(tx); } catch (e) { h.rolledBack = true; throw e; }
      },
    },
  };
});

import { DELETE } from "@/app/api/categories/[id]/route";
import { NextRequest } from "next/server";

const call = (id = "5") =>
  DELETE(new NextRequest(`http://localhost/api/categories/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  h.ops = [];
  h.exists = true;
  h.budgetsDeleted = 2;
  h.failAt = null;
  h.direct = 0;
  h.rolledBack = false;
});

describe("DELETE /api/categories/[id]", () => {
  it("removes the category's budgets first, then uncategorizes transactions, then deletes the category", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, budgetsRemoved: 2 });
    expect(h.ops).toEqual(["select", "delete-budgets", "uncategorize", "delete-category"]);
  });

  it("does everything inside one database transaction", async () => {
    await call();
    expect(h.direct).toBe(0);
  });

  it("rolls back and returns 500 when a step fails, instead of leaving transactions uncategorized", async () => {
    h.failAt = "delete-category";
    const res = await call();
    expect(res.status).toBe(500);
    expect(h.rolledBack).toBe(true);
  });

  it("returns 404 for a category that is not the user's and changes nothing", async () => {
    h.exists = false;
    const res = await call();
    expect(res.status).toBe(404);
    expect(h.ops).toEqual(["select"]);
  });

  it("rejects a malformed id", async () => {
    expect((await call("5abc")).status).toBe(400);
  });
});
