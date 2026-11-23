// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { randomBytes } from "node:crypto";

const h = vi.hoisted(() => ({
  exchangeCode: vi.fn(),
  getAccounts: vi.fn(),
  getBalance: vi.fn(),
  getTransactions: vi.fn(),
  importBankTransactions: vi.fn(),
  inserts: [] as unknown[],
  updates: [] as Record<string, unknown>[],
  existingAccounts: [] as unknown[],
}));

vi.mock("@/lib/api", () => ({
  requireAuth: async () => ({ session: {}, userId: 1, error: null }),
  applyRateLimit: () => null,
}));
vi.mock("@/lib/truelayer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/truelayer")>();
  return {
    ...actual,
    exchangeCode: h.exchangeCode,
    getAccounts: h.getAccounts,
    getBalance: h.getBalance,
    getTransactions: h.getTransactions,
  };
});
vi.mock("@/lib/bank-import", () => ({ importBankTransactions: h.importBankTransactions }));
vi.mock("@/lib/db", () => {
  const chain = (value: () => unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ["from", "where", "limit", "set", "values"]) c[m] = () => c;
    c.returning = () => chain(() => [{ id: 99 }]);
    c.then = (resolve: (v: unknown) => unknown) => resolve(value());
    return c;
  };
  return {
    db: {
      select: () => chain(() => h.existingAccounts),
      insert: () => ({ values: (v: unknown) => (h.inserts.push(v), chain(() => [{ id: 99 }])) }),
      update: () => ({ set: (v: Record<string, unknown>) => (h.updates.push(v), chain(() => [])) }),
    },
  };
});

import { GET as connect } from "@/app/api/truelayer/connect/route";
import { GET as callback } from "@/app/api/truelayer/callback/route";

const KEY = randomBytes(32).toString("base64");
const saved = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  h.inserts = [];
  h.updates = [];
  h.existingAccounts = [];
  process.env.BANK_TOKEN_KEY = KEY;
  process.env.TRUELAYER_CLIENT_ID = "client";
  process.env.TRUELAYER_CLIENT_SECRET = "secret";
  process.env.AUTH_URL = "http://localhost:3000";
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.exchangeCode.mockResolvedValue({ accessToken: "access-1", refreshToken: "refresh-1", expiresAt: new Date(Date.now() + 3600_000) });
  h.getAccounts.mockResolvedValue([{ account_id: "ext-1", display_name: "Current", account_type: "TRANSACTION", currency: "EUR" }]);
  h.getBalance.mockResolvedValue({ current: 10, currency: "EUR" });
  h.getTransactions.mockResolvedValue([]);
  h.importBankTransactions.mockResolvedValue({ imported: 0, categorized: 0 });
});
afterEach(() => {
  process.env = { ...saved };
});

const connectReq = () => connect(new NextRequest("http://localhost:3000/api/truelayer/connect"));
const callbackReq = (qs = "code=abc") => callback(new NextRequest(`http://localhost:3000/api/truelayer/callback?${qs}`));

describe("GET /api/truelayer/connect", () => {
  it("returns the bank's authorization URL when the key is configured", async () => {
    const res = await connectReq();
    expect(res.status).toBe(200);
    expect((await res.json()).url).toContain("client_id=client");
  });

  it("refuses with a clear message when BANK_TOKEN_KEY is missing, instead of sending the user to the bank", async () => {
    delete process.env.BANK_TOKEN_KEY;
    const res = await connectReq();
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/BANK_TOKEN_KEY/);
  });

  it("also refuses a malformed key", async () => {
    process.env.BANK_TOKEN_KEY = "too-short";
    expect((await connectReq()).status).toBe(503);
  });
});

describe("GET /api/truelayer/callback", () => {
  it("stores the tokens encrypted, never as plaintext", async () => {
    const res = await callbackReq();
    expect(res.headers.get("location")).toContain("bank_connected=1");

    const stored = [...h.inserts, ...h.updates] as Record<string, unknown>[];
    const withTokens = stored.filter((r) => "externalAccessToken" in r);
    expect(withTokens.length).toBeGreaterThan(0);
    for (const r of withTokens) {
      expect(String(r.externalAccessToken)).toMatch(/^enc:v1:/);
      expect(String(r.externalRefreshToken)).toMatch(/^enc:v1:/);
      expect(JSON.stringify(r)).not.toContain("access-1");
      expect(JSON.stringify(r)).not.toContain("refresh-1");
    }
  });

  it("does not use up the bank's one-time code when the key is missing", async () => {
    delete process.env.BANK_TOKEN_KEY;
    const res = await callbackReq();

    expect(res.headers.get("location")).toContain("bank_error=1");
    expect(h.exchangeCode).not.toHaveBeenCalled();
    expect(h.inserts).toEqual([]);
    expect(h.updates).toEqual([]);
  });

  it("sends the user back with an error when the bank reports one or no code arrives", async () => {
    expect((await callbackReq("error=access_denied")).headers.get("location")).toContain("bank_error=1");
    expect((await callbackReq("")).headers.get("location")).toContain("bank_error=1");
    expect(h.exchangeCode).not.toHaveBeenCalled();
  });

  it("reconnecting an existing account refreshes its tokens and clears the reconnect flag", async () => {
    h.existingAccounts = [{ id: 7 }];
    await callbackReq();
    const upd = h.updates.find((u) => "externalAccessToken" in u)!;
    expect(upd).toMatchObject({ needsReconnect: false, currency: "EUR" });
    expect(upd.connectedAt).toBeInstanceOf(Date);
  });
});
