// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  rows: [] as unknown[],
  sync: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  requireAuth: async () => ({ session: {}, userId: 1, error: null }),
  applyRateLimit: () => null,
  validateOrigin: () => true,
}));
vi.mock("@/lib/db", () => {
  const c: Record<string, unknown> = {};
  for (const m of ["from", "where"]) c[m] = () => c;
  c.then = (resolve: (v: unknown) => unknown) => resolve(h.rows);
  return { db: { select: () => c } };
});
vi.mock("@/lib/bank-sync", () => ({ syncBankAccount: h.sync }));

import { POST } from "@/app/api/truelayer/sync-stale/route";
import { resetSyncBackoff, isBackedOff } from "@/lib/sync-backoff";

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
const acct = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  name: `Account ${id}`,
  externalAccountId: `ext-${id}`,
  externalAccessToken: "a",
  externalRefreshToken: "r",
  externalTokenExpiresAt: null,
  needsReconnect: false,
  lastSyncedAt: null,
  ...over,
});
const call = () => POST(new NextRequest("http://localhost/api/truelayer/sync-stale", { method: "POST" }));

beforeEach(() => {
  vi.clearAllMocks();
  resetSyncBackoff();
  h.sync.mockResolvedValue({ status: "ok", imported: 2, categorized: 1, balance: 1, transferPairs: 0 });
});

describe("POST /api/truelayer/sync-stale", () => {
  it("syncs never-synced and stale accounts, but not recently synced ones", async () => {
    h.rows = [
      acct(1, { lastSyncedAt: minutesAgo(5) }), // fresh
      acct(2, { lastSyncedAt: minutesAgo(45) }), // stale
      acct(3), // never synced
    ];
    const body = await (await call()).json();

    expect(h.sync.mock.calls.map(([a]) => a.id)).toEqual([2, 3]);
    expect(body).toMatchObject({ synced: 2, imported: 4, failed: 0, needsReconnect: [] });
  });

  it("does not try accounts already flagged, and reports them for the banner", async () => {
    h.rows = [acct(1, { needsReconnect: true })];
    const body = await (await call()).json();

    expect(h.sync).not.toHaveBeenCalled();
    expect(body.needsReconnect).toEqual([{ id: 1, name: "Account 1" }]);
  });

  it("reports an account whose connection expired during this sync", async () => {
    h.rows = [acct(1)];
    h.sync.mockResolvedValue({ status: "needs_reconnect" });
    const body = await (await call()).json();

    expect(body.needsReconnect).toEqual([{ id: 1, name: "Account 1" }]);
    expect(body.synced).toBe(1);
  });

  it("counts transient failures separately from reconnects", async () => {
    h.rows = [acct(1), acct(2)];
    h.sync
      .mockResolvedValueOnce({ status: "error", message: "down" })
      .mockResolvedValueOnce({ status: "ok", imported: 1, categorized: 0, balance: 1, transferPairs: 0 });
    const body = await (await call()).json();

    expect(body).toMatchObject({ synced: 1, imported: 1, failed: 1, needsReconnect: [] });
  });

  it("does nothing when there are no bank accounts", async () => {
    h.rows = [];
    const body = await (await call()).json();
    expect(h.sync).not.toHaveBeenCalled();
    expect(body).toMatchObject({ synced: 0, imported: 0 });
  });
});

describe("POST /api/truelayer/sync-stale: back-off", () => {
  it("does not retry an account that just failed on the next poll", async () => {
    h.rows = [acct(1)];
    h.sync.mockResolvedValue({ status: "failed" });

    const first = await (await call()).json();
    expect(first).toMatchObject({ failed: 1, backedOff: 0 });
    expect(h.sync).toHaveBeenCalledTimes(1);

    const second = await (await call()).json();
    expect(h.sync).toHaveBeenCalledTimes(1); // not called again
    expect(second).toMatchObject({ synced: 0, failed: 0, backedOff: 1 });
  });

  it("keeps trying the healthy accounts while a failing one waits", async () => {
    h.rows = [acct(1), acct(2)];
    h.sync.mockImplementation(async (a: { id: number }) =>
      a.id === 1 ? { status: "failed" } : { status: "ok", imported: 1, categorized: 0, balance: 1, transferPairs: 0 }
    );
    await call();
    h.sync.mockClear();

    const body = await (await call()).json();
    expect(h.sync.mock.calls.map(([a]) => a.id)).toEqual([2]);
    expect(body).toMatchObject({ backedOff: 1, imported: 1 });
  });

  it("clears the back-off after a success", async () => {
    h.rows = [acct(1)];
    h.sync.mockResolvedValueOnce({ status: "failed" });
    await call();
    expect(isBackedOff(1)).toBe(true);

    resetSyncBackoff(); // time passes (the delay itself is tested separately)
    h.sync.mockResolvedValue({ status: "ok", imported: 0, categorized: 0, balance: 1, transferPairs: 0 });
    await call();
    expect(isBackedOff(1)).toBe(false);
  });

  it("does not back off an account that needs reconnecting (the banner handles it)", async () => {
    h.rows = [acct(1)];
    h.sync.mockResolvedValue({ status: "needs_reconnect" });
    await call();
    expect(isBackedOff(1)).toBe(false);
  });
});
