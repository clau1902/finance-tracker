// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ authed: true, consent: false, configured: true, set: null as Record<string, unknown> | null, limited: false }));

vi.mock("@/lib/api", () => ({
  requireAuth: async () =>
    h.authed ? { session: {}, userId: 7, error: null } : { session: null, userId: null, error: new Response("{}", { status: 401 }) },
  applyRateLimit: () => (h.limited ? new Response("{}", { status: 429 }) : null),
  validateOrigin: () => true,
}));
vi.mock("@/lib/ai-consent", () => ({
  isAiConfigured: () => h.configured,
  hasAiConsent: async () => h.consent,
}));
vi.mock("@/lib/db", () => {
  const c: Record<string, unknown> = {};
  c.set = (v: Record<string, unknown>) => ((h.set = v), c);
  c.where = () => c;
  c.then = (resolve: (v: unknown) => unknown) => resolve([]);
  return { db: { update: () => c } };
});

import { GET, PATCH } from "@/app/api/user/ai/route";

const patch = (body: unknown) =>
  PATCH(new NextRequest("http://localhost/api/user/ai", { method: "PATCH", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  h.authed = true;
  h.consent = false;
  h.configured = true;
  h.set = null;
  h.limited = false;
});

describe("/api/user/ai", () => {
  it("says whether the assistant exists and whether this user agreed", async () => {
    expect(await (await GET()).json()).toEqual({ available: true, enabled: false });
    h.consent = true;
    expect(await (await GET()).json()).toEqual({ available: true, enabled: true });
    h.configured = false;
    expect(await (await GET()).json()).toEqual({ available: false, enabled: true });
  });

  it("records the agreement with the time, and clears it when turned off", async () => {
    expect((await patch({ enabled: true })).status).toBe(200);
    expect(h.set?.aiConsentAt).toBeInstanceOf(Date);
    expect((await patch({ enabled: false })).status).toBe(200);
    expect(h.set).toEqual({ aiConsentAt: null });
  });

  it("will not turn it on where there is no AI key, but lets the user turn it off", async () => {
    h.configured = false;
    expect((await patch({ enabled: true })).status).toBe(409);
    expect(h.set).toBeNull();
    expect((await patch({ enabled: false })).status).toBe(200);
  });

  it("rejects anything that is not a plain on/off", async () => {
    for (const body of [{}, { enabled: "yes" }, { enabled: 1 }, "not json"]) {
      expect((await patch(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(h.set).toBeNull();
  });

  it("requires a signed-in user and is rate limited", async () => {
    h.authed = false;
    expect((await GET()).status).toBe(401);
    expect((await patch({ enabled: true })).status).toBe(401);
    h.authed = true;
    h.limited = true;
    expect((await patch({ enabled: true })).status).toBe(429);
    expect(h.set).toBeNull();
  });
});
