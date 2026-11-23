import { describe, it, expect } from "vitest";
import { computePace, WARNING_PCT, MIN_DAYS_FOR_PROJECTION } from "@/lib/budget-pace";

// Local-time dates, matching how the app builds month boundaries.
const at = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h);

describe("levels", () => {
  const now = at(2026, 3, 10);
  const pace = (spent: number, limit = 100) => computePace({ limit, spent, month: 3, year: 2026, now });

  it("is ok well under the limit and under pace", () => {
    expect(pace(10).level).toBe("ok");
  });

  it("warns from 80% of the limit", () => {
    expect(WARNING_PCT).toBe(80);
    expect(pace(79.99).level).not.toBe("warning");
    expect(pace(80).level).toBe("warning");
    expect(pace(100).level).toBe("warning"); // exactly at the limit is not over
  });

  it("is over only when spending exceeds the limit", () => {
    expect(pace(100.01).level).toBe("over");
    expect(pace(250).level).toBe("over");
  });

  it("flags a budget that is on pace to exceed the limit before it is near it", () => {
    // day 10 (9 full days elapsed): 40 spent -> ~137 projected for 31 days
    const p = pace(40);
    expect(p.pct).toBe(40);
    expect(p.level).toBe("projected_over");
    expect(p.projectedOverBy).toBeGreaterThan(0);
  });

  it("over beats warning beats projected_over", () => {
    expect(pace(120).level).toBe("over");
    expect(pace(90).level).toBe("warning");
  });

  it("treats a zero or negative limit as ok instead of dividing by zero", () => {
    expect(computePace({ limit: 0, spent: 50, month: 3, year: 2026, now }).level).toBe("ok");
    expect(computePace({ limit: 0, spent: 50, month: 3, year: 2026, now }).pct).toBe(0);
  });
});

describe("projection", () => {
  it("extrapolates a straight line over the whole month", () => {
    // 15 full days elapsed in a 30-day month, 150 spent -> 300
    const p = computePace({ limit: 400, spent: 150, month: 4, year: 2026, now: at(2026, 4, 16) });
    expect(p.daysInMonth).toBe(30);
    expect(p.projected).toBeCloseTo(300, 5);
    expect(p.projectedOverBy).toBe(0);
  });

  it("reports how far the projection exceeds the limit", () => {
    const p = computePace({ limit: 250, spent: 150, month: 4, year: 2026, now: at(2026, 4, 16) });
    expect(p.projectedOverBy).toBeCloseTo(50, 5);
  });

  it("counts part of the current day", () => {
    // noon on the 16th = 15.5 days elapsed
    const p = computePace({ limit: 1000, spent: 155, month: 4, year: 2026, now: at(2026, 4, 16, 12) });
    expect(p.projected).toBeCloseTo(300, 5);
  });

  it("does not project too early in the month (one big day-1 payment would be absurd)", () => {
    expect(MIN_DAYS_FOR_PROJECTION).toBe(5);
    const early = computePace({ limit: 100, spent: 90, month: 3, year: 2026, now: at(2026, 3, 3) });
    expect(early.projected).toBeNull();
    expect(early.level).toBe("warning"); // still flagged by the 80% rule
    const day6 = computePace({ limit: 100, spent: 10, month: 3, year: 2026, now: at(2026, 3, 6) });
    expect(day6.projected).not.toBeNull();
  });

  it("uses the real month length, including leap-year February", () => {
    const leap = computePace({ limit: 1, spent: 0, month: 2, year: 2028, now: at(2028, 2, 10) });
    const normal = computePace({ limit: 1, spent: 0, month: 2, year: 2027, now: at(2027, 2, 10) });
    expect(leap.daysInMonth).toBe(29);
    expect(normal.daysInMonth).toBe(28);
  });

  it("projects zero when nothing has been spent", () => {
    expect(computePace({ limit: 100, spent: 0, month: 3, year: 2026, now: at(2026, 3, 20) }).projected).toBe(0);
  });
});

describe("other months", () => {
  it("has no projection or daily allowance for a past month, and uses spending vs the limit", () => {
    const p = computePace({ limit: 100, spent: 120, month: 2, year: 2026, now: at(2026, 3, 20) });
    expect(p.isCurrentMonth).toBe(false);
    expect(p.projected).toBeNull();
    expect(p.dailyAllowance).toBeNull();
    expect(p.level).toBe("over");
  });

  it("treats the same month of another year as a different month", () => {
    const p = computePace({ limit: 100, spent: 10, month: 3, year: 2025, now: at(2026, 3, 20) });
    expect(p.isCurrentMonth).toBe(false);
  });

  it("has no projection for a future month", () => {
    const p = computePace({ limit: 100, spent: 0, month: 4, year: 2026, now: at(2026, 3, 20) });
    expect(p.isCurrentMonth).toBe(false);
    expect(p.projected).toBeNull();
  });
});

describe("daily allowance", () => {
  it("splits what is left over the remaining days, today included", () => {
    // March 21 -> 11 days left including today (21..31); 110 left -> 10/day
    const p = computePace({ limit: 200, spent: 90, month: 3, year: 2026, now: at(2026, 3, 21) });
    expect(p.remaining).toBe(110);
    expect(p.dailyAllowance).toBeCloseTo(10, 5);
  });

  it("is the whole remainder on the last day", () => {
    const p = computePace({ limit: 100, spent: 40, month: 3, year: 2026, now: at(2026, 3, 31) });
    expect(p.dailyAllowance).toBeCloseTo(60, 5);
  });

  it("is null once the limit is used up or exceeded", () => {
    expect(computePace({ limit: 100, spent: 100, month: 3, year: 2026, now: at(2026, 3, 10) }).dailyAllowance).toBeNull();
    expect(computePace({ limit: 100, spent: 130, month: 3, year: 2026, now: at(2026, 3, 10) }).dailyAllowance).toBeNull();
  });
});
