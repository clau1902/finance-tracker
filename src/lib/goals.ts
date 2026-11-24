/**
 * Savings goal progress. A goal follows one account: what counts as saved is how
 * much the account's balance has grown since the goal was created, so money that
 * was already there does not make a new goal look finished on day one.
 * Amounts are in the account's currency. Dates are calendar days ("YYYY-MM-DD").
 */

export type GoalStatus = "done" | "on_track" | "behind" | "overdue" | "no_deadline";

export interface GoalInput {
  targetAmount: number;
  /** Account balance when the goal was created (0 when existing money should count). */
  startingBalance: number;
  /** Day the goal was created. */
  createdOn: string;
  /** Day the goal should be reached by, if any. */
  deadline: string | null;
}

export interface GoalProgress {
  saved: number;
  remaining: number;
  /** 0-100, whole numbers; 100 only when the goal is reached. */
  percent: number;
  status: GoalStatus;
  /** How much to put aside per month to reach the goal in time; null without a usable deadline. */
  monthlyNeeded: number | null;
  daysLeft: number | null;
}

const DAY_MS = 86_400_000;
const DAYS_PER_MONTH = 30.4375;

const round2 = (n: number) => Math.round(n * 100) / 100;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** True for a real calendar day written as YYYY-MM-DD. */
export function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}

export function computeGoalProgress(goal: GoalInput, balance: number, today: string): GoalProgress {
  const saved = Math.max(0, round2(balance - goal.startingBalance));
  const remaining = Math.max(0, round2(goal.targetAmount - saved));
  const done = saved >= goal.targetAmount;
  const percent = done ? 100 : Math.min(99, Math.floor((saved / goal.targetAmount) * 100));

  const base = { saved, remaining, percent, monthlyNeeded: null as number | null, daysLeft: null as number | null };

  if (done) return { ...base, status: "done" };
  if (!goal.deadline) return { ...base, status: "no_deadline" };

  const daysLeft = daysBetween(today, goal.deadline);
  if (daysLeft < 0) return { ...base, status: "overdue" };

  // Within the last month everything that is left is needed "this month".
  const monthlyNeeded = round2(remaining / Math.max(1, daysLeft / DAYS_PER_MONTH));

  // On track = saved at least what a steady pace from creation to the deadline would have by now.
  const total = daysBetween(goal.createdOn, goal.deadline);
  const elapsed = Math.min(Math.max(daysBetween(goal.createdOn, today), 0), Math.max(total, 0));
  const expected = total > 0 ? (goal.targetAmount * elapsed) / total : goal.targetAmount;
  const status: GoalStatus = saved >= expected ? "on_track" : "behind";

  return { ...base, status, monthlyNeeded, daysLeft };
}
