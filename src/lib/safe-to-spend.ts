/**
 * "Safe to spend": how much of this month's budgets is still free to use.
 *
 * Room is counted per category, so a category that is already over its limit
 * does not eat into the room left in the others; the overage is reported
 * separately. Spending in categories that have no budget is not deducted (there
 * is no limit to deduct it from) but is returned so the user can see it.
 *
 * Amounts are summed as stored, without converting between currencies.
 */

export interface SafeToSpendInput {
  /** Current-month budgets with how much has been spent against each. */
  budgets: { limit: number; spent: number }[];
  /** Expense spending this month in categories that have no budget. */
  unbudgetedSpent: number;
  now?: Date;
}

export interface SafeToSpend {
  hasBudgets: boolean;
  budgeted: number;
  spent: number;
  /** Sum of the room left in each category that is still under its limit. */
  leftToSpend: number;
  /** Sum of how far each over-limit category has gone past its limit. */
  overBy: number;
  /** Days left in the month, today included. */
  daysLeft: number;
  /** leftToSpend spread over the days left. */
  perDay: number;
  /** perDay for the rest of this week (max 7 days, never past month end). */
  next7Days: number;
  unbudgetedSpent: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function computeSafeToSpend({ budgets, unbudgetedSpent, now = new Date() }: SafeToSpendInput): SafeToSpend {
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = daysInMonth - now.getDate() + 1;

  let budgeted = 0;
  let spent = 0;
  let leftToSpend = 0;
  let overBy = 0;
  for (const b of budgets) {
    budgeted += b.limit;
    spent += b.spent;
    if (b.spent > b.limit) overBy += b.spent - b.limit;
    else leftToSpend += b.limit - b.spent;
  }

  const perDay = leftToSpend / daysLeft;
  return {
    hasBudgets: budgets.length > 0,
    budgeted: round2(budgeted),
    spent: round2(spent),
    leftToSpend: round2(leftToSpend),
    overBy: round2(overBy),
    daysLeft,
    perDay: round2(perDay),
    next7Days: round2(perDay * Math.min(7, daysLeft)),
    unbudgetedSpent: round2(unbudgetedSpent),
  };
}
