// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ authed: true, limited: false, data: { exportedAt: "2026-11-25T10:00:00.000Z", user: { email: "a@b.c" } } as unknown, userId: 0 }));

vi.mock("@/lib/api", () => ({
  requireAuth: async () =>
    h.authed ? { session: {}, userId: 7, error: null } : { session: null, userId: null, error: new Response("{}", { status: 401 }) },
  applyRateLimit: () => (h.limited ? new Response("{}", { status: 429 }) : null),
}));
vi.mock("@/lib/user-export", () => ({
  getUserExport: async (id: number) => {
    h.userId = id;
    return h.data;
  },
}));

import { GET } from "@/app/api/user/export/route";

beforeEach(() => {
  h.authed = true;
  h.limited = false;
  h.userId = 0;
  h.data = { exportedAt: "2026-11-25T10:00:00.000Z", user: { email: "a@b.c" } };
});

describe("GET /api/user/export", () => {
  it("sends the signed-in user's data as a downloadable JSON file that is not cached", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(h.userId).toBe(7);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="financetrack-data-2026-11-25.json"');
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(JSON.parse(await res.text())).toEqual(h.data);
  });

  it("requires a signed-in user", async () => {
    h.authed = false;
    expect((await GET()).status).toBe(401);
  });

  it("is rate limited", async () => {
    h.limited = true;
    expect((await GET()).status).toBe(429);
  });

  it("404s when the user no longer exists", async () => {
    h.data = null;
    expect((await GET()).status).toBe(404);
  });
});
