// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({ inserted: [] as unknown[] }));

vi.mock("@/lib/api", () => ({
  requireAuth: async () => ({ session: {}, userId: 1, error: null }),
  applyRateLimit: () => null,
  validateOrigin: () => true,
}));

vi.mock("@/lib/db", () => {
  const chain = (value: () => unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ["from", "where", "values", "onConflictDoNothing", "returning"]) c[m] = () => c;
    c.then = (resolve: (v: unknown) => unknown) => resolve(value());
    return c;
  };
  return {
    db: {
      select: () => chain(() => [{ id: 3 }]), // the category belongs to the user
      insert: () => chain(() => state.inserted),
    },
  };
});

import { POST } from "@/app/api/budgets/route";

const post = () =>
  POST(
    new NextRequest("http://localhost/api/budgets", {
      method: "POST",
      body: JSON.stringify({ categoryId: 3, amount: 200, month: 3, year: 2026 }),
    })
  );

beforeEach(() => {
  state.inserted = [];
});

describe("POST /api/budgets", () => {
  it("creates a budget", async () => {
    state.inserted = [{ id: 1, categoryId: 3, amount: "200.00", month: 3, year: 2026 }];
    const res = await post();
    expect(res.status).toBe(201);
  });

  it("returns 409 when a budget for that category and month already exists", async () => {
    state.inserted = []; // onConflictDoNothing inserted nothing
    const res = await post();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/already exists/);
  });
});
