// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  confirm: vi.fn(),
  send: vi.fn(),
  user: undefined as Record<string, unknown> | undefined,
  inserted: null as Record<string, unknown> | null,
  updates: [] as Record<string, unknown>[],
  ipLimited: false,
  emailAllowed: true,
  sendFails: false,
  tokenRows: [] as unknown[],
}));

vi.mock("@/lib/api", () => ({
  applyRateLimit: () => (h.ipLimited ? new Response("{}", { status: 429 }) : null),
  validateOrigin: () => true,
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: () => ({ allowed: h.emailAllowed, remaining: 1 }) }));
vi.mock("bcryptjs", () => ({ default: { hash: async () => "hashed" } }));
vi.mock("@/lib/email", () => ({ sendPasswordResetEmail: vi.fn() }));
vi.mock("@/lib/email-verification", async (orig) => {
  const real = await orig<typeof import("@/lib/email-verification")>();
  return {
    ...real,
    confirmEmail: (...a: unknown[]) => h.confirm(...a),
    sendVerification: async (...a: unknown[]) => {
      h.send(...a);
      if (h.sendFails) throw new Error("smtp down");
    },
  };
});
vi.mock("@/lib/db", () => {
  const chain = (rows: () => unknown) => {
    const c: Record<string, unknown> = {};
    c.from = () => c;
    c.where = () => c;
    c.orderBy = () => c;
    c.limit = () => c;
    c.set = (v: Record<string, unknown>) => (h.updates.push(v), c);
    c.values = (v: Record<string, unknown>) => ((h.inserted ??= v), c);
    c.returning = async () => [{ id: 9 }];
    c.then = (resolve: (v: unknown) => unknown) => resolve(rows());
    return c;
  };
  return {
    db: {
      select: () => chain(() => (h.user ? [h.user] : h.tokenRows)),
      insert: () => chain(() => []),
      update: () => chain(() => []),
    },
  };
});

import { POST as verify } from "@/app/api/auth/verify-email/route";
import { POST as resend } from "@/app/api/auth/resend-verification/route";
import { POST as register } from "@/app/api/register/route";
import { POST as reset } from "@/app/api/auth/reset-password/route";

const call = (handler: (r: NextRequest) => Promise<Response>, path: string, body: unknown) =>
  handler(new NextRequest(`http://localhost${path}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  h.confirm.mockReset();
  h.send.mockReset();
  h.user = undefined;
  h.inserted = null;
  h.updates = [];
  h.ipLimited = false;
  h.emailAllowed = true;
  h.sendFails = false;
  h.tokenRows = [];
  vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/auth/verify-email", () => {
  it("confirms with a good token", async () => {
    h.confirm.mockResolvedValue(true);
    const res = await call(verify, "/api/auth/verify-email", { token: "abc" });
    expect(res.status).toBe(200);
    expect(h.confirm).toHaveBeenCalledWith("abc");
  });

  it("says the same thing for a bad, used or expired token", async () => {
    h.confirm.mockResolvedValue(false);
    const res = await call(verify, "/api/auth/verify-email", { token: "abc" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("This link is invalid or has expired.");
  });

  it("rejects missing or silly input without looking anything up", async () => {
    for (const body of [{}, { token: "" }, { token: 5 }, { token: "x".repeat(300) }, "not json"]) {
      expect((await call(verify, "/api/auth/verify-email", body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(h.confirm).not.toHaveBeenCalled();
  });

  it("is rate limited", async () => {
    h.ipLimited = true;
    expect((await call(verify, "/api/auth/verify-email", { token: "abc" })).status).toBe(429);
    expect(h.confirm).not.toHaveBeenCalled();
  });
});

describe("POST /api/auth/resend-verification", () => {
  const ask = (email = "ana@example.com") => call(resend, "/api/auth/resend-verification", { email });

  it("sends a new link to an unconfirmed address", async () => {
    h.user = { id: 7, email: "ana@example.com", verifiedAt: null };
    expect((await ask()).status).toBe(200);
    expect(h.send).toHaveBeenCalledWith(7, "ana@example.com");
  });

  it("gives the same answer, and sends nothing, for an unknown address, a confirmed one, or when confirmation is off", async () => {
    const answers: unknown[] = [];
    h.user = undefined;
    answers.push(await (await ask()).json());
    h.user = { id: 7, email: "ana@example.com", verifiedAt: new Date() };
    answers.push(await (await ask()).json());
    vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "");
    h.user = { id: 7, email: "ana@example.com", verifiedAt: null };
    answers.push(await (await ask()).json());
    expect(h.send).not.toHaveBeenCalled();
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
  });

  it("does not send more than a few emails to one address, and does not say so", async () => {
    h.user = { id: 7, email: "ana@example.com", verifiedAt: null };
    h.emailAllowed = false;
    const res = await ask();
    expect(res.status).toBe(200);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("still answers normally if the email cannot be sent", async () => {
    h.user = { id: 7, email: "ana@example.com", verifiedAt: null };
    h.sendFails = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await ask()).status).toBe(200);
  });

  it("rejects a malformed address and is rate limited per IP", async () => {
    expect((await ask("not-an-email")).status).toBe(400);
    h.ipLimited = true;
    expect((await ask()).status).toBe(429);
  });
});

describe("POST /api/register with confirmation", () => {
  const signUp = () =>
    call(register, "/api/register", { name: "Ana", email: "Ana@Example.com", password: "a-long-password-1", currency: "EUR" });

  it("emails a link and says confirmation is required", async () => {
    const res = await signUp();
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ success: true, verificationRequired: true });
    expect(h.send).toHaveBeenCalledWith(9, "ana@example.com");
  });

  it("sends nothing and says so when confirmation is off", async () => {
    vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "");
    expect(await (await signUp()).json()).toEqual({ success: true, verificationRequired: false });
    expect(h.send).not.toHaveBeenCalled();
  });

  it("still creates the account if the email fails, so the person can ask for a new link", async () => {
    h.sendFails = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await signUp();
    expect(res.status).toBe(201);
    expect((await res.json()).verificationRequired).toBe(true);
  });
});

describe("POST /api/auth/reset-password", () => {
  it("also counts the address as confirmed, because the reset link arrived by email", async () => {
    h.tokenRows = [{ id: 3, userId: 7 }];
    const res = await call(reset, "/api/auth/reset-password", { token: "t", password: "a-long-password-1" });
    expect(res.status).toBe(200);
    const userUpdate = h.updates[0];
    expect(userUpdate.password).toBe("hashed");
    expect(userUpdate).toHaveProperty("emailVerifiedAt");
  });
});
