import { describe, it, expect } from "vitest";
import { computeGoalProgress, isCalendarDay } from "@/lib/goals";

const goal = { targetAmount: 3000, startingBalance: 1000, createdOn: "2026-01-01", deadline: "2026-12-31" as string | null };

describe("computeGoalProgress", () => {
  it("counts only what was added since the goal was created", () => {
    const p = computeGoalProgress(goal, 1600, "2026-04-01");
    expect(p.saved).toBe(600);
    expect(p.remaining).toBe(2400);
    expect(p.percent).toBe(20);
  });

  it("does not look finished on day one when the account already held more than the target", () => {
    const p = computeGoalProgress({ ...goal, startingBalance: 5000 }, 5000, "2026-01-01");
    expect(p.saved).toBe(0);
    expect(p.status).not.toBe("done");
    expect(p.percent).toBe(0);
  });

  it("counts the existing balance when the starting balance is 0", () => {
    expect(computeGoalProgress({ ...goal, startingBalance: 0 }, 1200, "2026-02-01").saved).toBe(1200);
  });

  it("is done at the target and caps at 100%", () => {
    const p = computeGoalProgress(goal, 4500, "2026-06-01");
    expect(p).toMatchObject({ status: "done", percent: 100, remaining: 0, monthlyNeeded: null });
    expect(p.saved).toBe(3500);
  });

  it("never shows 100% before the goal is reached", () => {
    const p = computeGoalProgress(goal, 3999.9, "2026-06-01");
    expect(p.saved).toBe(2999.9);
    expect(p.percent).toBe(99);
    expect(p.status).not.toBe("done");
  });

  it("treats a balance below the start as nothing saved, not negative", () => {
    const p = computeGoalProgress(goal, 400, "2026-03-01");
    expect(p.saved).toBe(0);
    expect(p.remaining).toBe(3000);
  });

  it("works from a negative starting balance", () => {
    const p = computeGoalProgress({ ...goal, startingBalance: -200 }, 300, "2026-03-01");
    expect(p.saved).toBe(500);
  });

  it("has no pace or monthly amount without a deadline", () => {
    const p = computeGoalProgress({ ...goal, deadline: null }, 1500, "2026-03-01");
    expect(p).toMatchObject({ status: "no_deadline", monthlyNeeded: null, daysLeft: null });
  });

  it("is on track when saved matches a steady pace, behind when it does not", () => {
    // Created Jan 1, due Dec 31 (364 days): halfway through (day 182) a steady pace is 1500.
    const onTrack = computeGoalProgress(goal, 1000 + 1500, "2026-07-02");
    expect(onTrack.status).toBe("on_track");
    const behind = computeGoalProgress(goal, 1000 + 1400, "2026-07-02");
    expect(behind.status).toBe("behind");
  });

  it("is on track right after creation", () => {
    expect(computeGoalProgress(goal, 1000, "2026-01-01").status).toBe("on_track");
  });

  it("says how much to put aside each month", () => {
    // 2400 left, 6 months (~182.6 days) to go -> about 400 a month.
    const p = computeGoalProgress(goal, 1600, "2026-07-01");
    expect(p.daysLeft).toBe(183);
    expect(p.monthlyNeeded).toBeCloseTo(2400 / (183 / 30.4375), 1);
  });

  it("asks for everything that is left within the last month", () => {
    const p = computeGoalProgress(goal, 1600, "2026-12-20");
    expect(p.monthlyNeeded).toBe(2400);
  });

  it("is overdue after the deadline when not reached, and done wins when reached", () => {
    expect(computeGoalProgress(goal, 1600, "2027-01-02").status).toBe("overdue");
    expect(computeGoalProgress(goal, 4000, "2027-01-02").status).toBe("done");
  });

  it("is still open on the deadline day", () => {
    const p = computeGoalProgress(goal, 1600, "2026-12-31");
    expect(p.daysLeft).toBe(0);
    expect(p.status).toBe("behind");
  });

  it("copes with a deadline on the creation day", () => {
    const p = computeGoalProgress({ ...goal, deadline: "2026-01-01" }, 1100, "2026-01-01");
    expect(p.status).toBe("behind");
  });

  it("rounds to cents", () => {
    const p = computeGoalProgress({ ...goal, startingBalance: 0.1 }, 0.4, "2026-02-01");
    expect(p.saved).toBe(0.3);
  });
});

describe("isCalendarDay", () => {
  it("accepts real days only", () => {
    expect(isCalendarDay("2026-02-28")).toBe(true);
    expect(isCalendarDay("2028-02-29")).toBe(true);
    for (const bad of ["2026-02-30", "2026-13-01", "2026-1-1", "tomorrow", "", "2026-02-28T00:00:00Z"]) {
      expect(isCalendarDay(bad), bad).toBe(false);
    }
  });
});
