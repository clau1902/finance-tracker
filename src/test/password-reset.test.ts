// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { PgDialect } from "drizzle-orm/pg-core";

const h = vi.hoisted(() => ({
  user: undefined as Record<string, unknown> | undefined,
  tokenRow: undefined as { userId: number } | undefined,
  ops: [] as { op: string; table?: unknown; values?: Record<string, unknown>; where?: unknown }[],
  sent: [] as { to: string; url: string }[],
  ipLimited: false,
  emailAllowed: true,
  originOk: true,
  failUpdate: false,
}));

vi.mock("@/lib/api", () => ({
  applyRateLimit: () => (h.ipLimited ? new Response("{}", { status: 429 }) : null),
  validateOrigin: () => h.originOk,
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: () => ({ allowed: h.emailAllowed, remaining: 1 }) }));
vi.mock("bcryptjs", () => ({ default: { hash: async (p: string) => `hashed(${p})` } }));
vi.mock("@/lib/email", () => ({ sendPasswordResetEmail: async (to: string, url: string) => void h.sent.push({ to, url }) }));
vi.mock("@/lib/db", () => {
  const chain = (op: string, table?: unknown) => {
    const rec: (typeof h.ops)[number] = { op, table };
    h.ops.push(rec);
    const c: Record<string, unknown> = {};
    c.from = () => c;
    c.where = (w: unknown) => ((rec.where = w), c);
    c.orderBy = () => c;
    c.limit = () => c;
    c.set = (v: Record<string, unknown>) => ((rec.values = v), c);
    c.values = (v: Record<string, unknown>) => ((rec.values = v), c);
    c.returning = async () => (h.tokenRow ? [h.tokenRow] : []);
    c.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      op === "update" && h.failUpdate ? reject(new Error("db down")) : resolve(op === "select" && h.user ? [h.user] : []);
    return c;
  };
  const db = {
    select: () => chain("select"),
    insert: (t: unknown) => chain("insert", t),
    update: (t: unknown) => chain("update", t),
    delete: (t: unknown) => chain("delete", t),
  };
  return { db: { ...db, transaction: async (fn: (tx: typeof db) => unknown) => fn(db) } };
});

import { POST as forgot } from "@/app/api/auth/forgot-password/route";
import { POST as reset } from "@/app/api/auth/reset-password/route";
import { hashToken } from "@/lib/token-hash";
import { emailVerificationTokens, passwordResetTokens, users } from "@/lib/schema";

const dialect = new PgDialect();
const sqlOf = (w: unknown) => dialect.sqlToQuery(w as Parameters<PgDialect["sqlToQuery"]>[0]);
const call = (handler: (r: NextRequest) => Promise<Response>, body: unknown) =>
  handler(new NextRequest("http://localhost/x", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  h.user = undefined;
  h.tokenRow = undefined;
  h.ops = [];
  h.sent = [];
  h.ipLimited = false;
  h.emailAllowed = true;
  h.originOk = true;
  h.failUpdate = false;
});

describe("forgot password", () => {
  const ask = (email = "ana@example.com") => call(forgot, { email });

  it("emails the token but stores only its hash, replacing earlier links", async () => {
    h.user = { id: 7, email: "ana@example.com" };
    expect((await ask()).status).toBe(200);
    const token = h.sent[0].url.split("token=")[1];
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const insert = h.ops.find((o) => o.op === "insert")!;
    expect(insert.values!.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(insert.values)).not.toContain(token);
    // earlier links of this user are removed before the new one is stored
    const userDelete = h.ops.findIndex((o) => o.op === "delete" && sqlOf(o.where).sql.includes('"user_id"'));
    expect(userDelete).toBeGreaterThan(-1);
    expect(userDelete).toBeLessThan(h.ops.indexOf(insert));
  });

  it("clears out expired links of both kinds", async () => {
    await ask();
    const expired = h.ops.filter((o) => o.op === "delete" && sqlOf(o.where).sql.includes('"expires_at" <'));
    expect(expired.map((o) => o.table)).toEqual([passwordResetTokens, emailVerificationTokens]);
  });

  it("answers the same for an unknown address, and stores and sends nothing", async () => {
    const known = await (async () => ((h.user = { id: 7, email: "ana@example.com" }), (await ask()).json()))();
    h.user = undefined;
    h.ops = [];
    h.sent = [];
    expect(await (await ask("nobody@example.com")).json()).toEqual(known);
    expect(h.ops.some((o) => o.op === "insert")).toBe(false);
    expect(h.sent).toEqual([]);
  });

  it("stops sending to one address after a few requests, without saying so", async () => {
    h.user = { id: 7, email: "ana@example.com" };
    h.emailAllowed = false;
    const res = await ask();
    expect(res.status).toBe(200);
    expect(h.sent).toEqual([]);
    expect(h.ops).toEqual([]);
  });

  it("is rate limited per address of the caller, and checks the origin", async () => {
    h.ipLimited = true;
    expect((await ask()).status).toBe(429);
    h.ipLimited = false;
    h.originOk = false;
    expect((await ask()).status).toBe(403);
    expect(h.ops).toEqual([]);
  });
});

describe("reset password", () => {
  const submit = (over: Record<string, unknown> = {}) => call(reset, { token: "raw-token", password: "a-long-password-1", ...over });

  it("uses up the link by its hash, then changes the password and confirms the address", async () => {
    h.tokenRow = { userId: 7 };
    expect((await submit()).status).toBe(200);
    const consume = h.ops[0];
    expect(consume.op).toBe("delete");
    const { sql, params } = sqlOf(consume.where);
    expect(params).toContain(hashToken("raw-token"));
    expect(params).not.toContain("raw-token");
    expect(sql).toContain('"expires_at" >');
    const update = h.ops.find((o) => o.op === "update")!;
    expect(update.table).toBe(users);
    expect(update.values!.password).toBe("hashed(a-long-password-1)");
    expect(update.values).toHaveProperty("emailVerifiedAt");
    expect(h.ops.at(-1)!.op).toBe("delete"); // any other link of the user goes too
  });

  it("changes nothing for an unknown, used or expired link", async () => {
    const res = await submit();
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("This reset link is invalid or has expired.");
    expect(h.ops.some((o) => o.op === "update")).toBe(false);
  });

  it("rejects weak or oversized input without touching the database", async () => {
    for (const over of [{ password: "short1" }, { password: "no-numbers-at-all-here" }, { password: "a1".repeat(60) }, { token: "" }, { token: "x".repeat(300) }]) {
      expect((await submit(over)).status, JSON.stringify(over)).toBe(400);
    }
    expect((await call(reset, "not json")).status).toBe(400);
    expect(h.ops).toEqual([]);
  });

  it("reports a database failure as a failure", async () => {
    h.tokenRow = { userId: 7 };
    h.failUpdate = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await submit()).status).toBe(500);
  });

  it("is rate limited and checks the origin", async () => {
    h.ipLimited = true;
    expect((await submit()).status).toBe(429);
    h.ipLimited = false;
    h.originOk = false;
    expect((await submit()).status).toBe(403);
    expect(h.ops).toEqual([]);
  });
});
