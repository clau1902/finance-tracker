// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  updates: [] as Record<string, unknown>[],
  selectRows: [] as unknown[],
  getBalance: vi.fn(),
  getTransactions: vi.fn(),
  refreshAccessToken: vi.fn(),
  importBankTransactions: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  const thenable = (value: unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ["from", "where"]) c[m] = () => c;
    c.then = (resolve: (v: unknown) => unknown) => resolve(value);
    return c;
  };
  return {
    db: {
      select: () => thenable(h.selectRows), // default []: pairTransfers sees fewer than 2 linked accounts
      update: () => ({
        set: (values: Record<string, unknown>) => {
          h.updates.push(values);
          return thenable([]);
        },
      }),
    },
  };
});

vi.mock("@/lib/bank-import", () => ({ importBankTransactions: h.importBankTransactions }));

vi.mock("@/lib/truelayer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/truelayer")>();
  return {
    ...actual,
    getBalance: h.getBalance,
    getTransactions: h.getTransactions,
    refreshAccessToken: h.refreshAccessToken,
  };
});

import { purgeExpiredBankCredentials, syncBankAccount, type SyncableAccount } from "@/lib/bank-sync";
import { BankAuthError } from "@/lib/truelayer";

const inOneHour = () => new Date(Date.now() + 3_600_000);
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);
const account = (over: Partial<SyncableAccount> = {}): SyncableAccount => ({
  id: 1,
  userId: 1,
  externalAccountId: "ext-1",
  externalAccessToken: "access-old",
  externalRefreshToken: "refresh-1",
  externalTokenExpiresAt: inOneHour(),
  connectedAt: daysAgo(1),
  lastSyncedAt: null,
  ...over,
});

const flagged = (key: string, value: unknown) => h.updates.some((u) => u[key] === value);

beforeEach(() => {
  h.updates = [];
  h.selectRows = [];
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.getBalance.mockResolvedValue({ current: 120.5, available: 120.5, currency: "EUR" });
  h.getTransactions.mockResolvedValue([]);
  h.importBankTransactions.mockResolvedValue({ imported: 3, categorized: 2 });
  h.refreshAccessToken.mockResolvedValue({
    accessToken: "access-new",
    refreshToken: null,
    expiresAt: inOneHour(),
  });
});

describe("syncBankAccount", () => {
  it("uses a still-valid token without refreshing, and records the sync", async () => {
    const out = await syncBankAccount(account());

    expect(out).toMatchObject({ status: "ok", imported: 3, balance: 120.5 });
    expect(h.refreshAccessToken).not.toHaveBeenCalled();
    expect(h.getBalance).toHaveBeenCalledWith("access-old", "ext-1");
    expect(flagged("needsReconnect", false)).toBe(true);
    expect(h.updates.some((u) => u.lastSyncedAt instanceof Date)).toBe(true);
  });

  it("refreshes an expired token first and syncs with the new one", async () => {
    const out = await syncBankAccount(account({ externalTokenExpiresAt: new Date(Date.now() - 1000) }));

    expect(out.status).toBe("ok");
    expect(h.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(h.getBalance).toHaveBeenCalledWith("access-new", "ext-1");
    expect(flagged("externalAccessToken", "access-new")).toBe(true);
  });

  it("refreshes when the token age is unknown", async () => {
    await syncBankAccount(account({ externalTokenExpiresAt: null }));
    expect(h.refreshAccessToken).toHaveBeenCalledTimes(1);
  });

  it("renews once and retries when the bank rejects a token that looked valid", async () => {
    h.getBalance.mockRejectedValueOnce(new BankAuthError()).mockResolvedValue({ current: 5, available: 5, currency: "EUR" });

    const out = await syncBankAccount(account());

    expect(out.status).toBe("ok");
    expect(h.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(h.getBalance).toHaveBeenCalledTimes(2);
  });

  it("asks the user to reconnect when the refresh token is no longer valid", async () => {
    h.refreshAccessToken.mockRejectedValue(new BankAuthError("Bank connection expired"));

    const out = await syncBankAccount(account({ externalTokenExpiresAt: new Date(0) }));

    expect(out).toEqual({ status: "needs_reconnect" });
    expect(flagged("needsReconnect", true)).toBe(true);
    expect(h.importBankTransactions).not.toHaveBeenCalled();
  });

  it("asks to reconnect for an old connection that has no refresh token", async () => {
    h.getBalance.mockRejectedValue(new BankAuthError());

    const out = await syncBankAccount(account({ externalRefreshToken: null, externalTokenExpiresAt: null }));

    expect(out).toEqual({ status: "needs_reconnect" });
    expect(h.refreshAccessToken).not.toHaveBeenCalled();
    expect(flagged("needsReconnect", true)).toBe(true);
  });

  it("does NOT ask to reconnect when the bank is merely unreachable", async () => {
    h.getTransactions.mockRejectedValue(new Error("TrueLayer failed: 503"));

    const out = await syncBankAccount(account());

    expect(out.status).toBe("error");
    expect(flagged("needsReconnect", true)).toBe(false);
    expect(h.importBankTransactions).not.toHaveBeenCalled();
  });

  it("does NOT ask to reconnect when only the token refresh failed transiently", async () => {
    h.refreshAccessToken.mockRejectedValue(new Error("TrueLayer token refresh failed: 502"));

    const out = await syncBankAccount(account({ externalTokenExpiresAt: new Date(0) }));

    expect(out.status).toBe("error");
    expect(flagged("needsReconnect", true)).toBe(false);
  });

  it("keeps a rotated refresh token and updates sibling accounts that shared the old one", async () => {
    h.refreshAccessToken.mockResolvedValue({
      accessToken: "access-new",
      refreshToken: "refresh-2",
      expiresAt: inOneHour(),
    });

    await syncBankAccount(account({ externalTokenExpiresAt: new Date(0) }));

    const withRefresh = h.updates.filter((u) => u.externalRefreshToken === "refresh-2");
    expect(withRefresh.length).toBe(2); // this account, then the siblings
  });

  it("runs only one sync at a time per account", async () => {
    let release!: () => void;
    h.getBalance.mockImplementation(
      () => new Promise((resolve) => { release = () => resolve({ current: 1, available: 1, currency: "EUR" }); })
    );

    const first = syncBankAccount(account());
    const second = syncBankAccount(account());
    await new Promise((r) => setTimeout(r, 0));
    release();
    await Promise.all([first, second]);

    expect(h.getBalance).toHaveBeenCalledTimes(1);
    expect(h.importBankTransactions).toHaveBeenCalledTimes(1);
  });
});

describe("credential lifetime limits", () => {
  const wiped = () =>
    h.updates.some(
      (u) => u.externalAccessToken === null && u.externalRefreshToken === null && u.needsReconnect === true
    );

  it("deletes the tokens and asks to reconnect once the connection is older than the limit", async () => {
    const out = await syncBankAccount(account({ connectedAt: daysAgo(31) }));

    expect(out).toEqual({ status: "needs_reconnect" });
    expect(wiped()).toBe(true);
    expect(h.refreshAccessToken).not.toHaveBeenCalled();
    expect(h.getBalance).not.toHaveBeenCalled();
  });

  it("does the same when the app hasn't synced for too long", async () => {
    const out = await syncBankAccount(account({ connectedAt: daysAgo(20), lastSyncedAt: daysAgo(15) }));

    expect(out).toEqual({ status: "needs_reconnect" });
    expect(wiped()).toBe(true);
    expect(h.getBalance).not.toHaveBeenCalled();
  });

  it("treats a refresh token with no recorded connection date as expired", async () => {
    const out = await syncBankAccount(account({ connectedAt: null }));
    expect(out).toEqual({ status: "needs_reconnect" });
    expect(wiped()).toBe(true);
  });

  it("keeps syncing inside both limits", async () => {
    const out = await syncBankAccount(account({ connectedAt: daysAgo(29), lastSyncedAt: daysAgo(13) }));
    expect(out.status).toBe("ok");
    expect(wiped()).toBe(false);
  });

  it("leaves an old-style connection without a refresh token to the normal auth handling", async () => {
    const out = await syncBankAccount(account({ externalRefreshToken: null, connectedAt: null }));
    expect(out.status).toBe("ok"); // still-valid access token, nothing to expire
    expect(wiped()).toBe(false);
  });
});

describe("purgeExpiredBankCredentials", () => {
  it("wipes only accounts past a limit and reports how many", async () => {
    h.selectRows = [
      { id: 1, connectedAt: daysAgo(40), lastSyncedAt: daysAgo(1) }, // too old
      { id: 2, connectedAt: daysAgo(10), lastSyncedAt: daysAgo(1) }, // fine
      { id: 3, connectedAt: daysAgo(20), lastSyncedAt: daysAgo(16) }, // idle
      { id: 4, connectedAt: null, lastSyncedAt: null }, // unknown age
    ];

    expect(await purgeExpiredBankCredentials()).toBe(3);
    expect(h.updates).toEqual([
      { externalAccessToken: null, externalRefreshToken: null, externalTokenExpiresAt: null, needsReconnect: true },
    ]);
  });

  it("does nothing when everything is within limits", async () => {
    h.selectRows = [{ id: 1, connectedAt: daysAgo(2), lastSyncedAt: daysAgo(1) }];
    expect(await purgeExpiredBankCredentials()).toBe(0);
    expect(h.updates).toEqual([]);
  });
});
