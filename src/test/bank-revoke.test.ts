// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({
  rows: [] as { access: string | null; refresh: string | null }[],
  refresh: vi.fn(),
  del: vi.fn(),
  neverEnds: false,
}));

vi.mock("@/lib/db", () => {
  const c: Record<string, unknown> = {};
  c.from = () => c;
  c.where = () => c;
  c.then = (resolve: (v: unknown) => unknown) => (h.neverEnds ? undefined : resolve(h.rows));
  return { db: { select: () => c } };
});
vi.mock("@/lib/secret-box", () => ({
  decryptSecret: (v: string) => {
    if (v === "unreadable") throw new Error("bad key");
    return v.replace(/^enc:/, "");
  },
}));
vi.mock("@/lib/truelayer", () => ({ refreshAccessToken: h.refresh, deleteCredential: h.del }));

import { revokeUserBankAccess } from "@/lib/bank-revoke";

beforeEach(() => {
  h.rows = [];
  h.neverEnds = false;
  h.refresh.mockReset();
  h.del.mockReset();
  h.refresh.mockImplementation(async (r: string) => ({ accessToken: `fresh-for-${r}` }));
  h.del.mockResolvedValue(undefined);
  process.env.TRUELAYER_CLIENT_ID = "id";
  process.env.TRUELAYER_CLIENT_SECRET = "secret";
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("revokeUserBankAccess", () => {
  it("does nothing for a user without bank connections", async () => {
    expect(await revokeUserBankAccess(1)).toEqual({ revoked: 0, failed: 0 });
    expect(h.del).not.toHaveBeenCalled();
  });

  it("cancels a connection once even when several accounts share it, with a fresh token", async () => {
    h.rows = [
      { access: "enc:a1", refresh: "enc:r1" },
      { access: "enc:a1", refresh: "enc:r1" },
      { access: "enc:a2", refresh: "enc:r2" },
    ];
    expect(await revokeUserBankAccess(1)).toEqual({ revoked: 2, failed: 0 });
    expect(h.del).toHaveBeenCalledTimes(2);
    expect(h.del).toHaveBeenCalledWith("fresh-for-r1");
    expect(h.del).toHaveBeenCalledWith("fresh-for-r2");
  });

  it("uses the stored access token when there is no refresh token", async () => {
    h.rows = [{ access: "enc:only-access", refresh: null }];
    expect(await revokeUserBankAccess(1)).toEqual({ revoked: 1, failed: 0 });
    expect(h.refresh).not.toHaveBeenCalled();
    expect(h.del).toHaveBeenCalledWith("only-access");
  });

  it("counts failures but never throws, and still cancels the others", async () => {
    h.rows = [
      { access: "enc:a1", refresh: "enc:r1" },
      { access: "enc:a2", refresh: "enc:r2" },
    ];
    h.del.mockRejectedValueOnce(new Error("TrueLayer credential deletion failed: 500"));
    expect(await revokeUserBankAccess(1)).toEqual({ revoked: 1, failed: 1 });
  });

  it("counts credentials it cannot read", async () => {
    h.rows = [{ access: "unreadable", refresh: null }, { access: "enc:ok", refresh: null }];
    expect(await revokeUserBankAccess(1)).toEqual({ revoked: 1, failed: 1 });
  });

  it("does not put tokens in the log", async () => {
    h.rows = [{ access: "enc:SECRET-ACCESS", refresh: "enc:SECRET-REFRESH" }];
    h.del.mockRejectedValue(new Error("TrueLayer credential deletion failed: 401"));
    await revokeUserBankAccess(1);
    const logged = JSON.stringify((console.error as unknown as ReturnType<typeof vi.fn>).mock.calls);
    expect(logged).not.toContain("SECRET");
  });

  it("gives up after a while instead of holding the deletion", async () => {
    vi.useFakeTimers();
    h.neverEnds = true;
    const pending = revokeUserBankAccess(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await pending).toEqual({ revoked: 0, failed: 0 });
    vi.useRealTimers();
  });
});
