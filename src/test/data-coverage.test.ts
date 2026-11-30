// @vitest-environment node
import { describe, it, expect } from "vitest";
import { computeCoverage, type CoverageAccount } from "@/lib/data-coverage";

const now = new Date("2026-11-27T12:00:00Z");
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const hoursAgo = (h: number) => new Date(now.getTime() - h * 60 * 60 * 1000);

const bank = (over: Partial<CoverageAccount> = {}): CoverageAccount => ({
  name: "Main", type: "checking", bankLinked: true,
  connectedAt: day("2026-11-10"), lastSyncedAt: hoursAgo(2), needsReconnect: false,
  firstTransaction: day("2026-08-20"), lastTransaction: day("2026-11-26"), transactionCount: 120, ...over,
});
const manual = (over: Partial<CoverageAccount> = {}): CoverageAccount =>
  bank({ name: "Cash", bankLinked: false, connectedAt: null, lastSyncedAt: null, ...over });

const coverage = (accounts: CoverageAccount[], recent = { expenseCount: 40, uncategorizedCount: 2 }) =>
  computeCoverage({ accounts, recent, recentDays: 90, now });

describe("computeCoverage", () => {
  it("says the data starts at the earliest transaction and that banks give about 90 days", () => {
    const c = coverage([bank(), manual({ firstTransaction: day("2026-09-15") })]);
    expect(c).toMatchObject({ firstTransaction: "2026-08-20", historyDays: 99, totalTransactions: 240 });
    expect(c.notes.join(" ")).toMatch(/earliest transaction is from 2026-08-20/);
    expect(c.notes.join(" ")).toMatch(/about the last 90 days/);
  });

  it("calls a recently synced account up to date and stays quiet about it", () => {
    const c = coverage([bank()]);
    expect(c.accounts[0]).toMatchObject({ status: "up_to_date", source: "bank", daysSinceSync: 0 });
    expect(c.notes.join(" ")).not.toMatch(/Main/);
  });

  it("flags a linked account that has not updated for days", () => {
    const c = coverage([bank({ lastSyncedAt: hoursAgo(12 * 24) })]);
    expect(c.accounts[0]).toMatchObject({ status: "not_synced_recently", daysSinceSync: 12 });
    expect(c.notes.join(" ")).toMatch(/"Main": last updated from the bank 12 day\(s\) ago/);
  });

  it("flags a bank connection that has ended, whether flagged or past our own limits", () => {
    const flagged = coverage([bank({ needsReconnect: true })]);
    expect(flagged.accounts[0].status).toBe("needs_reconnect");
    expect(flagged.notes.join(" ")).toMatch(/connection has ended.*Accounts page/);

    const tooOld = coverage([bank({ connectedAt: day("2026-09-01"), lastSyncedAt: hoursAgo(1) })]); // over 30 days
    expect(tooOld.accounts[0].status).toBe("needs_reconnect");
  });

  it("treats a connection that sat unused past our idle limit as ended", () => {
    expect(coverage([bank({ lastSyncedAt: null })]).accounts[0].status).toBe("needs_reconnect"); // connected 17 days ago
  });

  it("flags a linked account that has never been updated", () => {
    const c = coverage([bank({ lastSyncedAt: null, connectedAt: hoursAgo(3 * 24) })]);
    expect(c.accounts[0]).toMatchObject({ status: "never_synced", lastSynced: null, daysSinceSync: null });
  });

  it("says a hand-entered account is only as complete as the user keeps it", () => {
    const c = coverage([manual({ lastTransaction: day("2026-10-02") })]);
    expect(c.accounts[0]).toMatchObject({ status: "manual", source: "entered by hand" });
    expect(c.notes.join(" ")).toMatch(/entered by hand; its latest transaction is from 2026-10-02/);
    expect(c.notes.join(" ")).not.toMatch(/90 days/); // no bank, so no bank-history note
  });

  it("warns when much recent spending has no category, but not on a handful of rows", () => {
    expect(coverage([bank()], { expenseCount: 40, uncategorizedCount: 16 }).notes.join(" ")).toMatch(/40% of the last 90 days/);
    expect(coverage([bank()], { expenseCount: 3, uncategorizedCount: 3 }).notes.join(" ")).not.toMatch(/no category/);
    expect(coverage([bank()], { expenseCount: 40, uncategorizedCount: 4 }).notes.join(" ")).not.toMatch(/no category/);
  });

  it("copes with a brand-new user", () => {
    const c = coverage([], { expenseCount: 0, uncategorizedCount: 0 });
    expect(c).toMatchObject({ totalTransactions: 0, firstTransaction: null, historyDays: 0 });
    expect(c.notes).toEqual(["There are no transactions yet, so there is nothing to answer questions from."]);
  });
});
