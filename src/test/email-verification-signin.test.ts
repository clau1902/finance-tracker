// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));

vi.mock("bcryptjs", () => ({ default: { compare: async (plain: string, hash: string) => hash === `hash-of-${plain}` } }));
vi.mock("@/lib/email", () => ({ sendVerificationEmail: vi.fn() }));
vi.mock("@/lib/db", () => {
  const c: Record<string, unknown> = {};
  c.from = () => c;
  c.where = () => c;
  c.orderBy = () => c;
  c.then = (resolve: (v: unknown) => unknown) => resolve(h.rows);
  return { db: { select: () => c } };
});

import { authenticate, EmailNotVerifiedError } from "@/lib/credentials-auth";

const creds = { email: "ana@example.com", password: "secret-password-1" };
const unverified = { id: 1, name: "Ana", email: "ana@example.com", password: "hash-of-secret-password-1", emailVerifiedAt: null };
const verified = { ...unverified, emailVerifiedAt: new Date() };

beforeEach(() => {
  h.rows = [unverified];
});
afterEach(() => vi.unstubAllEnvs());

describe("sign-in when email confirmation is required", () => {
  beforeEach(() => vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "true"));

  it("refuses an unconfirmed address, but only after the password was right", async () => {
    await expect(authenticate(creds)).rejects.toBeInstanceOf(EmailNotVerifiedError);
  });

  it("does not hint that an account exists when the password is wrong", async () => {
    expect(await authenticate({ ...creds, password: "wrong" })).toBeNull();
  });

  it("does not hint that an account exists for an unknown address", async () => {
    h.rows = [];
    expect(await authenticate(creds)).toBeNull();
  });

  it("lets a confirmed address in", async () => {
    h.rows = [verified];
    expect(await authenticate(creds)).toMatchObject({ id: "1", email: "ana@example.com" });
  });
});

describe("sign-in when confirmation is not required", () => {
  it("lets an unconfirmed address in", async () => {
    vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "");
    expect(await authenticate(creds)).toMatchObject({ id: "1" });
  });
});
