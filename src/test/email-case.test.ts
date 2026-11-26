// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { PgDialect } from "drizzle-orm/pg-core";

const h = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  where: [] as unknown[],
  inserted: null as Record<string, unknown> | null,
  insertError: null as unknown,
}));

vi.mock("@/lib/api", () => ({ applyRateLimit: () => null, validateOrigin: () => true }));
vi.mock("bcryptjs", () => ({
  default: {
    hash: async () => "hashed",
    compare: async (plain: string, hash: string) => hash === `hash-of-${plain}`,
  },
}));
vi.mock("@/lib/email", () => ({ sendPasswordResetEmail: vi.fn(async () => {}) }));
vi.mock("@/lib/token-cleanup", () => ({ purgeExpiredTokens: async () => {} }));
vi.mock("@/lib/db", () => {
  const chain = (rows: () => unknown) => {
    const c: Record<string, unknown> = {};
    c.from = () => c;
    c.where = (w: unknown) => (h.where.push(w), c);
    c.orderBy = () => c;
    c.limit = () => c;
    c.set = () => c;
    c.values = (v: Record<string, unknown>) => ((h.inserted ??= v), c); // keep the first insert: the user row
    c.returning = async () => {
      if (h.insertError) throw h.insertError;
      return [{ id: 9 }];
    };
    c.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      if (h.insertError && h.inserted) return reject(h.insertError);
      return resolve(rows());
    };
    return c;
  };
  return { db: { select: () => chain(() => h.rows), insert: () => chain(() => [{ id: 9 }]), update: () => chain(() => []), delete: () => chain(() => []) } };
});

import { authenticate } from "@/lib/credentials-auth";
import { registerSchema } from "@/lib/validate";
import { POST as register } from "@/app/api/register/route";
import { POST as forgot } from "@/app/api/auth/forgot-password/route";

const dialect = new PgDialect();
// The first query of each route is the lookup by email.
const lastCondition = () => dialect.sqlToQuery(h.where[0] as Parameters<PgDialect["sqlToQuery"]>[0]);

const user = (over: Record<string, unknown>) => ({ id: 1, name: "Ana", email: "Ana@Example.com", password: "hash-of-secret-password-1", ...over });

beforeEach(() => {
  h.rows = [];
  h.where = [];
  h.inserted = null;
  h.insertError = null;
});

describe("email addresses ignore capital letters", () => {
  it("normalises on sign-up: lowercase and trimmed", () => {
    const parsed = registerSchema.parse({ name: "A", email: "  Ana@Example.COM ", password: "a-long-password-1", currency: "EUR" });
    expect(parsed.email).toBe("ana@example.com");
  });

  it("signs in with any capitalisation, comparing without regard to case in the database", async () => {
    h.rows = [user({})]; // stored the old way, with capitals
    const result = await authenticate({ email: "  ANA@example.com ", password: "secret-password-1" });
    expect(result).toEqual({ id: "1", email: "Ana@Example.com", name: "Ana" });
    const { sql, params } = lastCondition();
    expect(sql).toContain('lower("users"."email")');
    expect(params).toEqual(["ana@example.com"]);
  });

  it("does not sign in with a wrong password, an unknown address or a malformed one", async () => {
    h.rows = [user({})];
    expect(await authenticate({ email: "ana@example.com", password: "nope" })).toBeNull();
    h.rows = [];
    expect(await authenticate({ email: "nobody@example.com", password: "secret-password-1" })).toBeNull();
    expect(await authenticate({ email: "not-an-email", password: "x" })).toBeNull();
    expect(await authenticate({ email: "ana@example.com" })).toBeNull();
  });

  it("lets the password decide when old data holds two accounts for one address", async () => {
    h.rows = [
      user({ id: 1, email: "Dan@x.com", name: "First", password: "hash-of-first-password-1" }),
      user({ id: 2, email: "dan@x.com", name: "Second", password: "hash-of-second-password-1" }),
    ];
    expect((await authenticate({ email: "dan@x.com", password: "second-password-1" }))?.name).toBe("Second");
    expect((await authenticate({ email: "DAN@x.com", password: "first-password-1" }))?.name).toBe("First");
  });
});

describe("sign-up", () => {
  const post = (email: string) =>
    register(new NextRequest("http://localhost/api/register", { method: "POST", body: JSON.stringify({ name: "Ana", email, password: "a-long-password-1", currency: "EUR" }) }));

  it("stores the address in lowercase", async () => {
    expect((await post("Ana@Example.COM")).status).toBe(201);
    expect(h.inserted?.email).toBe("ana@example.com");
  });

  it("refuses an address that exists in another capitalisation", async () => {
    h.rows = [user({ email: "Ana@Example.com" })];
    expect((await post("ana@example.com")).status).toBe(409);
    expect(h.inserted).toBeNull();
    expect(lastCondition().params).toEqual(["ana@example.com"]);
  });

  it("answers 409, not 500, when the database catches a simultaneous duplicate", async () => {
    h.insertError = { cause: { code: "23505" } };
    expect((await post("ana@example.com")).status).toBe(409);
  });

  it("still reports other database failures as failures", async () => {
    h.insertError = new Error("connection lost");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await post("ana@example.com")).status).toBe(500);
  });
});

describe("password reset", () => {
  it("finds the account whatever the capitalisation", async () => {
    h.rows = [{ id: 1, email: "Ana@Example.com" }];
    const res = await forgot(new NextRequest("http://localhost/api/auth/forgot-password", { method: "POST", body: JSON.stringify({ email: "ANA@EXAMPLE.COM" }) }));
    expect(res.status).toBe(200);
    const { sql, params } = lastCondition();
    expect(sql).toContain('lower("users"."email")');
    expect(params).toEqual(["ana@example.com"]);
  });
});
