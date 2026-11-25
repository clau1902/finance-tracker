// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const h = vi.hoisted(() => ({
  ops: [] as { op: string; table?: unknown; values?: Record<string, unknown>; where?: unknown }[],
  selectRows: [] as unknown[],
  sent: [] as { to: string; url: string }[],
}));

vi.mock("@/lib/email", () => ({ sendVerificationEmail: async (to: string, url: string) => void h.sent.push({ to, url }) }));
vi.mock("@/lib/db", () => {
  const chain = (op: string, table?: unknown) => {
    const rec: { op: string; table?: unknown; values?: Record<string, unknown>; where?: unknown } = { op, table };
    h.ops.push(rec);
    const c: Record<string, unknown> = {};
    c.from = () => c;
    c.where = (w: unknown) => ((rec.where = w), c);
    c.limit = () => c;
    c.set = (v: Record<string, unknown>) => ((rec.values = v), c);
    c.values = (v: Record<string, unknown>) => ((rec.values = v), c);
    c.then = (resolve: (v: unknown) => unknown) => resolve(op === "select" ? h.selectRows : []);
    return c;
  };
  return { db: { select: () => chain("select"), insert: (t: unknown) => chain("insert", t), update: (t: unknown) => chain("update", t), delete: (t: unknown) => chain("delete", t) } };
});

import { confirmEmail, createVerificationToken, hashToken, isEmailVerificationRequired, sendVerification, VERIFICATION_TTL_MS } from "@/lib/email-verification";
import { emailVerificationTokens, users } from "@/lib/schema";

const dialect = new PgDialect();
const NOW = new Date("2026-11-25T10:00:00.000Z");

beforeEach(() => {
  h.ops = [];
  h.selectRows = [];
  h.sent = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("hashToken", () => {
  it("is stable, and is not the token", () => {
    expect(hashToken("abc")).toBe(hashToken("abc"));
    expect(hashToken("abc")).not.toBe(hashToken("abd"));
    expect(hashToken("abc")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken("abc")).not.toContain("abc");
  });
});

describe("isEmailVerificationRequired", () => {
  it("is off unless switched on with exactly 'true'", () => {
    vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "");
    expect(isEmailVerificationRequired()).toBe(false);
    vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "yes");
    expect(isEmailVerificationRequired()).toBe(false);
    vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "true");
    expect(isEmailVerificationRequired()).toBe(true);
  });
});

describe("createVerificationToken", () => {
  it("stores only a hash, valid for 24 hours, after removing older links", async () => {
    const token = await createVerificationToken(7, NOW);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(h.ops.map((o) => o.op)).toEqual(["delete", "insert"]);
    const stored = h.ops[1].values!;
    expect(stored.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored.userId).toBe(7);
    expect((stored.expiresAt as Date).getTime()).toBe(NOW.getTime() + VERIFICATION_TTL_MS);
  });

  it("makes a different token each time", async () => {
    expect(await createVerificationToken(7)).not.toBe(await createVerificationToken(7));
  });
});

describe("sendVerification", () => {
  it("emails a link that carries the real token, built from the public URL", async () => {
    vi.stubEnv("AUTH_URL", "https://finance.example.com");
    await sendVerification(7, "ana@example.com");
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].to).toBe("ana@example.com");
    const token = h.sent[0].url.split("token=")[1];
    expect(h.sent[0].url).toBe(`https://finance.example.com/auth/verify-email?token=${token}`);
    expect(h.ops.find((o) => o.op === "insert")!.values!.tokenHash).toBe(hashToken(token));
  });
});

describe("confirmEmail", () => {
  it("looks the token up by its hash and requires it to be unexpired", async () => {
    await confirmEmail("the-token", NOW);
    const { sql, params } = dialect.sqlToQuery(h.ops[0].where as Parameters<PgDialect["sqlToQuery"]>[0]);
    expect(params).toContain(hashToken("the-token"));
    expect(params).not.toContain("the-token");
    expect(sql).toContain('"expires_at" >');
    expect(params).toContain(NOW.toISOString());
  });

  it("confirms the user and uses up their links when the token is good", async () => {
    h.selectRows = [{ id: 1, userId: 7 }];
    expect(await confirmEmail("good", NOW)).toBe(true);
    const update = h.ops.find((o) => o.op === "update")!;
    expect(update.table).toBe(users);
    expect(update.values).toEqual({ emailVerifiedAt: NOW });
    const del = h.ops.find((o) => o.op === "delete")!;
    expect(del.table).toBe(emailVerificationTokens);
  });

  it("changes nothing for an unknown, used or expired token", async () => {
    h.selectRows = [];
    expect(await confirmEmail("bad", NOW)).toBe(false);
    expect(h.ops.map((o) => o.op)).toEqual(["select"]);
  });
});
