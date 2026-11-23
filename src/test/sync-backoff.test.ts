import { describe, it, expect, beforeEach } from "vitest";
import { backoffDelayMs, isBackedOff, recordSyncFailure, recordSyncSuccess, resetSyncBackoff } from "@/lib/sync-backoff";

const MIN = 60_000;
beforeEach(() => resetSyncBackoff());

describe("sync back-off", () => {
  it("doubles the wait with each consecutive failure and caps it at an hour", () => {
    expect([1, 2, 3, 4, 5, 6, 20].map((n) => backoffDelayMs(n) / MIN)).toEqual([5, 10, 20, 40, 60, 60, 60]);
  });

  it("is not active for an account that never failed", () => {
    expect(isBackedOff(1)).toBe(false);
  });

  it("holds an account back until the delay has passed", () => {
    const t0 = 1_000_000;
    recordSyncFailure(1, t0);
    expect(isBackedOff(1, t0 + 4 * MIN)).toBe(true);
    expect(isBackedOff(1, t0 + 5 * MIN)).toBe(false);
  });

  it("waits longer after repeated failures", () => {
    const t0 = 0;
    recordSyncFailure(1, t0);
    recordSyncFailure(1, t0 + 5 * MIN); // second failure: 10 minutes
    expect(isBackedOff(1, t0 + 14 * MIN)).toBe(true);
    expect(isBackedOff(1, t0 + 15 * MIN)).toBe(false);
  });

  it("forgets the failures after a success, and tracks accounts separately", () => {
    recordSyncFailure(1, 0);
    recordSyncFailure(2, 0);
    recordSyncSuccess(1);
    expect(isBackedOff(1, 1)).toBe(false);
    expect(isBackedOff(2, 1)).toBe(true);
  });
});
