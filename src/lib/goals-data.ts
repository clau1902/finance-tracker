import { db } from "@/lib/db";
import { accounts, savingsGoals } from "@/lib/schema";
import { and, eq, asc } from "drizzle-orm";
import { computeGoalProgress, type GoalProgress } from "@/lib/goals";

export interface GoalWithProgress extends GoalProgress {
  id: number;
  name: string;
  accountId: number;
  accountName: string;
  currency: string;
  targetAmount: number;
  deadline: string | null;
  balance: number;
}

/** Today as a calendar day in the server's local time. */
export function localToday(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export async function getGoals(userId: number, goalId?: number): Promise<GoalWithProgress[]> {
  const rows = await db
    .select({ goal: savingsGoals, account: accounts })
    .from(savingsGoals)
    .innerJoin(accounts, eq(savingsGoals.accountId, accounts.id))
    .where(
      goalId === undefined
        ? eq(savingsGoals.userId, userId)
        : and(eq(savingsGoals.userId, userId), eq(savingsGoals.id, goalId))
    )
    .orderBy(asc(savingsGoals.createdAt), asc(savingsGoals.id));

  const today = localToday();
  return rows.map(({ goal, account }) => {
    const balance = Number(account.balance);
    const progress = computeGoalProgress(
      {
        targetAmount: Number(goal.targetAmount),
        startingBalance: Number(goal.startingBalance),
        createdOn: goal.createdAt.toISOString().slice(0, 10),
        deadline: goal.deadline,
      },
      balance,
      today
    );
    return {
      id: goal.id,
      name: goal.name,
      accountId: account.id,
      accountName: account.name,
      currency: account.currency,
      targetAmount: Number(goal.targetAmount),
      deadline: goal.deadline,
      balance,
      ...progress,
    };
  });
}
