import { describe, it, expect } from "vitest";
import { computeSafeToSpend } from "@/lib/safe-to-spend";

const NOV_23 = new Date(2026, 10, 23, 12); // 30-day month, 8 days left including today

describe("computeSafeToSpend", () => {
  it("spreads the room left across the days left, today included", () => {
    const r = computeSafeToSpend({
      budgets: [
        { limit: 400, spent: 100 },
        { limit: 200, spent: 40 },
      ],
      unbudgetedSpent: 0,
      now: NOV_23,
    });
    expect(r.leftToSpend).toBe(460);
    expect(r.daysLeft).toBe(8);
    expect(r.perDay).toBe(57.5);
    expect(r.next7Days).toBe(402.5);
    expect(r.hasBudgets).toBe(true);
  });

  it("does not let an over-limit category eat into the room left in others", () => {
    const r = computeSafeToSpend({
      budgets: [
        { limit: 100, spent: 150 }, // 50 over
        { limit: 300, spent: 100 }, // 200 left
      ],
      unbudgetedSpent: 0,
      now: NOV_23,
    });
    expect(r.leftToSpend).toBe(200);
    expect(r.overBy).toBe(50);
  });

  it("reports nothing left when every budget is used up", () => {
    const r = computeSafeToSpend({ budgets: [{ limit: 100, spent: 100 }, { limit: 50, spent: 80 }], unbudgetedSpent: 0, now: NOV_23 });
    expect(r.leftToSpend).toBe(0);
    expect(r.perDay).toBe(0);
    expect(r.overBy).toBe(30);
  });

  it("on the last day, the whole remainder is for today and the week is not extended past month end", () => {
    const r = computeSafeToSpend({ budgets: [{ limit: 90, spent: 0 }], unbudgetedSpent: 0, now: new Date(2026, 10, 30, 9) });
    expect(r.daysLeft).toBe(1);
    expect(r.perDay).toBe(90);
    expect(r.next7Days).toBe(90);
  });

  it("on the 1st there is the whole month ahead", () => {
    const r = computeSafeToSpend({ budgets: [{ limit: 300, spent: 0 }], unbudgetedSpent: 0, now: new Date(2026, 10, 1, 0, 5) });
    expect(r.daysLeft).toBe(30);
    expect(r.perDay).toBe(10);
  });

  it("copes with February in a leap year", () => {
    const r = computeSafeToSpend({ budgets: [{ limit: 290, spent: 0 }], unbudgetedSpent: 0, now: new Date(2028, 1, 1, 12) });
    expect(r.daysLeft).toBe(29);
    expect(r.perDay).toBe(10);
  });

  it("returns the spending no budget covers without deducting it", () => {
    const r = computeSafeToSpend({ budgets: [{ limit: 100, spent: 20 }], unbudgetedSpent: 55.555, now: NOV_23 });
    expect(r.unbudgetedSpent).toBe(55.56);
    expect(r.leftToSpend).toBe(80);
  });

  it("says there are no budgets when there are none", () => {
    const r = computeSafeToSpend({ budgets: [], unbudgetedSpent: 10, now: NOV_23 });
    expect(r.hasBudgets).toBe(false);
    expect(r.leftToSpend).toBe(0);
  });
});
