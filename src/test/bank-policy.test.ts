import { describe, it, expect } from "vitest";
import { credentialExpiry, MAX_CONNECTION_AGE_DAYS, MAX_IDLE_DAYS } from "@/lib/bank-policy";

const now = new Date("2026-12-01T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

describe("credentialExpiry", () => {
  it("uses a 30 day connection limit and a 14 day idle limit", () => {
    expect(MAX_CONNECTION_AGE_DAYS).toBe(30);
    expect(MAX_IDLE_DAYS).toBe(14);
  });

  it("is valid for a recent, active connection", () => {
    expect(credentialExpiry({ connectedAt: daysAgo(5), lastSyncedAt: daysAgo(0) }, now)).toBeNull();
  });

  it("expires by age even if it is used every day", () => {
    expect(credentialExpiry({ connectedAt: daysAgo(31), lastSyncedAt: daysAgo(0) }, now)).toBe("age");
  });

  it("is still valid on the last allowed day", () => {
    expect(credentialExpiry({ connectedAt: daysAgo(30), lastSyncedAt: daysAgo(0) }, now)).toBeNull();
  });

  it("expires when idle too long", () => {
    expect(credentialExpiry({ connectedAt: daysAgo(25), lastSyncedAt: daysAgo(15) }, now)).toBe("idle");
  });

  it("counts idle time from the connection when it was never synced", () => {
    expect(credentialExpiry({ connectedAt: daysAgo(10), lastSyncedAt: null }, now)).toBeNull();
    expect(credentialExpiry({ connectedAt: daysAgo(16), lastSyncedAt: null }, now)).toBe("idle");
  });

  it("treats an unknown connection date as expired", () => {
    expect(credentialExpiry({ connectedAt: null, lastSyncedAt: daysAgo(1) }, now)).toBe("age");
  });
});
