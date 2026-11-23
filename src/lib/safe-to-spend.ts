/**
 * "Safe to spend": how much of this month's budgets is still free to use.
 *
 * Room is counted per category, so a category that is already over its limit
 * does not eat into the room left in the others; the overage is reported
 * separately. Spending in categories that have no budget is not deducted (there
 * is no limit to deduct it from) but is returned so the user can see it.
 *
 * Bills known to be coming before the month ends (recurring payments) are set
 * aside from the room of the budget they belong to, capped at that room, so the
 * per-day figure does not promise money that rent or a subscription will take.
 * Bills in categories without a budget are returned but not deducted.
 *
 * Amounts are summed as stored, without converting between currencies.
 */

export interface SafeToSpendInput {
  /** Current-month budgets with how much has been spent against each. */
  budgets: { categoryId?: number | null; limit: number; spent: number }[];
  /** Expense spending this month in categories that have no budget. */
  unbudgetedSpent: number;
  /** Expected recurring expenses from today to month end. */
  upcomingBills?: { categoryId: number | null; amount: number }[];
  now?: Date;
}

export interface SafeToSpend {
  hasBudgets: boolean;
  budgeted: number;
  spent: number;
  /** Room left in categories still under their limit, after setting aside upcoming bills. */
  leftToSpend: number;
  /** Upcoming bills set aside from budget room (already taken out of leftToSpend). */
  reservedForBills: number;
  /** Upcoming bills in categories with no budget (not deducted). */
  upcomingUnbudgeted: number;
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

export function computeSafeToSpend({ budgets, unbudgetedSpent, upcomingBills = [], now = new Date() }: SafeToSpendInput): SafeToSpend {
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = daysInMonth - now.getDate() + 1;

  let budgeted = 0;
  let spent = 0;
  let leftToSpend = 0;
  let overBy = 0;
  let reservedForBills = 0;

  const billsByCategory = new Map<number, number>();
  let upcomingUnbudgeted = 0;
  const budgetedCategories = new Set(budgets.map((b) => b.categoryId).filter((c): c is number => c != null));
  for (const bill of upcomingBills) {
    if (bill.categoryId != null && budgetedCategories.has(bill.categoryId)) {
      billsByCategory.set(bill.categoryId, (billsByCategory.get(bill.categoryId) ?? 0) + bill.amount);
    } else {
      upcomingUnbudgeted += bill.amount;
    }
  }

  for (const b of budgets) {
    budgeted += b.limit;
    spent += b.spent;
    if (b.spent > b.limit) {
      overBy += b.spent - b.limit;
      continue;
    }
    const room = b.limit - b.spent;
    const reserved = Math.min(room, b.categoryId != null ? (billsByCategory.get(b.categoryId) ?? 0) : 0);
    reservedForBills += reserved;
    leftToSpend += room - reserved;
  }

  const perDay = leftToSpend / daysLeft;
  return {
    hasBudgets: budgets.length > 0,
    budgeted: round2(budgeted),
    spent: round2(spent),
    leftToSpend: round2(leftToSpend),
    reservedForBills: round2(reservedForBills),
    upcomingUnbudgeted: round2(upcomingUnbudgeted),
    overBy: round2(overBy),
    daysLeft,
    perDay: round2(perDay),
    next7Days: round2(perDay * Math.min(7, daysLeft)),
    unbudgetedSpent: round2(unbudgetedSpent),
  };
}
