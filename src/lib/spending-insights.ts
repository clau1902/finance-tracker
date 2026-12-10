/**
 * Figures the AI assistant uses to suggest where to cut spending. The numbers are
 * worked out here, not by the model, so a suggestion can quote them as they are.
 * All amounts are in the user's main currency. Months are "YYYY-MM" (UTC, like the
 * rest of the app's month bucketing).
 */

import { cleanToolOutput } from "@/lib/chat-guard";

export interface MonthlySpend {
  month: string;
  categoryId: number | null;
  category: string;
  amount: number;
}

export interface InsightInput {
  /** The month in progress, e.g. "2026-11". */
  currentMonth: string;
  daysElapsed: number;
  daysInMonth: number;
  /** Expense totals per month and category for the current month and the three before it. */
  spend: MonthlySpend[];
  /** Budgets of the current month with what has been spent against each. */
  budgets: { categoryId: number; category: string; limit: number; spent: number }[];
  /** Recurring expenses, already in the main currency. */
  recurring: { name: string; monthly: number; category: string | null; frequency: string }[];
  goals: { name: string; currency: string; remaining: number; monthlyNeeded: number | null; status: string; deadline: string | null }[];
  /** Currencies whose spending could not be converted and was left out. */
  unconverted: string[];
  /** "What if" cuts the user asked about; the saving is worked out here too. */
  cuts?: Cut[];
}

/** Spending less in a category (by a share or a set amount a month), or cancelling one recurring payment. */
export type Cut =
  | { kind: "category"; category: string; percent?: number; amountPerMonth?: number }
  | { kind: "recurring"; name: string };

export interface WhatIf {
  cuts: { description: string; monthlySaving: number }[];
  totalMonthlySaving: number;
  totalYearlySaving: number;
  /** For each unfinished goal: what it needs, and how long it would take if all of the saving went to it. */
  goals: { name: string; monthlyNeeded: number | null; savingCoversPercent: number | null; monthsToFinish: number | null }[];
  problems: string[];
}

export type Trend = "rising" | "falling" | "steady" | "new";

export interface CategoryInsight {
  category: string;
  averagePerMonth: number;
  lastMonth: number;
  thisMonthSoFar: number;
  /** Where this month is heading at the current pace; null in the first days of the month. */
  projectedThisMonth: number | null;
  /** Last full month against the months before it; null with fewer than two full months of history. */
  trend: Trend | null;
  budget: { limit: number; spent: number; over: boolean } | null;
}

export interface Insights {
  currentMonth: string;
  daysElapsed: number;
  daysInMonth: number;
  /** Full months the averages are based on (0 to 3). */
  historyMonths: number;
  averageMonthlySpend: number;
  spentThisMonthSoFar: number;
  categories: CategoryInsight[];
  /** Everything that repeats (rent and bills as well as streaming and memberships), so each item names its category. */
  recurringExpenses: { totalMonthly: number; items: InsightInput["recurring"] };
  overBudget: { category: string; limit: number; spent: number }[];
  goals: InsightInput["goals"];
  whatIf?: WhatIf;
  notes: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The month `back` months before `month` ("2026-01", 1 -> "2025-12"). */
export function monthBefore(month: string, back: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) - back;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** Fewer than this many days into the month, a projection is mostly noise. */
const MIN_DAYS_FOR_PROJECTION = 5;
/** A change counts as a trend when it is at least this share of the earlier average... */
const TREND_RATIO = 0.25;
/** ...and at least this share of total monthly spending, so tiny categories do not make noise. */
const TREND_MIN_SHARE = 0.02;
const MAX_CATEGORIES = 10;
const MAX_RECURRING = 10;
/** Above this share of spending without a category, advice about categories is unreliable. */
const UNCATEGORIZED_WARN_SHARE = 0.2;

const norm = (v: string) => v.trim().toLowerCase();
const lookupNames = (name: string) => [norm(name), norm(String(cleanToolOutput(name, "name")))];
const MAX_CUTS = 8;

/**
 * The saving from the cuts the user asked about, from their usual monthly spending.
 * A recurring payment is already part of its category's spending, so the savings in one
 * category never add up to more than that category's average.
 */
export function computeWhatIf(
  cuts: Cut[],
  categories: { name: string; average: number }[],
  recurring: InsightInput["recurring"],
  goals: InsightInput["goals"]
): WhatIf {
  const problems: string[] = [];
  const done: { description: string; monthlySaving: number; bucket: string }[] = [];
  const names = categories.filter((c) => c.average > 0).map((c) => c.name);

  for (const cut of cuts.slice(0, MAX_CUTS)) {
    if (cut.kind === "category") {
      const matches = categories.filter(c => c.average > 0 && lookupNames(c.name).includes(norm(cut.category)));
      if (matches.length > 1) {
        problems.push("Several spending categories match that name. Ask for a more specific name.");
        continue;
      }
      const row = matches[0];
      if (!row || row.average <= 0) {
        problems.push(`There is no usual spending in "${cut.category}". Categories with spending: ${names.join(", ") || "none"}.`);
        continue;
      }
      if ((cut.percent === undefined) === (cut.amountPerMonth === undefined)) {
        problems.push(`For "${cut.category}", give either percent or amountPerMonth.`);
        continue;
      }
      const saving = cut.percent !== undefined ? (row.average * Math.min(cut.percent, 100)) / 100 : Math.min(cut.amountPerMonth!, row.average);
      done.push({
        description: cut.percent !== undefined ? `Spend ${cut.percent}% less on ${row.name}` : `Spend ${round2(saving)} less a month on ${row.name}`,
        monthlySaving: saving,
        bucket: norm(row.name),
      });
    } else {
      const matches = recurring.filter((r) => lookupNames(r.name).includes(norm(cut.name)));
      const found = matches.length > 0 ? matches : recurring.filter((r) => lookupNames(r.name).some(name => name.includes(norm(cut.name))));
      if (found.length !== 1) {
        problems.push(
          found.length === 0
            ? `There is no recurring payment called "${cut.name}". Recurring payments: ${recurring.map((r) => r.name).join(", ") || "none"}.`
            : `"${cut.name}" matches several recurring payments (${found.map((r) => r.name).join(", ")}); use the full name.`
        );
        continue;
      }
      const item = found[0];
      done.push({
        description: `Cancel ${item.name}`,
        monthlySaving: item.monthly,
        bucket: item.category ? norm(item.category) : `recurring:${norm(item.name)}`,
      });
    }
  }

  // Never save more in a category than is usually spent there (a cancelled payment is part of it).
  const cap = new Map(categories.map((c) => [norm(c.name), c.average]));
  const byBucket = new Map<string, number>();
  for (const d of done) byBucket.set(d.bucket, (byBucket.get(d.bucket) ?? 0) + d.monthlySaving);
  let total = 0;
  for (const [bucket, sum] of byBucket) total += Math.min(sum, cap.get(bucket) ?? sum);
  if ([...byBucket].some(([bucket, sum]) => sum > (cap.get(bucket) ?? Infinity))) {
    problems.push("Some cuts overlap (a recurring payment is part of its category's spending), so the total counts each category at most once at its usual amount.");
  }

  return {
    cuts: done.map((d) => ({ description: d.description, monthlySaving: round2(d.monthlySaving) })),
    totalMonthlySaving: round2(total),
    totalYearlySaving: round2(total * 12),
    goals: goals.map((g) => ({
      name: g.name,
      monthlyNeeded: g.monthlyNeeded,
      savingCoversPercent: g.monthlyNeeded && total > 0 ? Math.round((total / g.monthlyNeeded) * 100) : null,
      monthsToFinish: total > 0 && g.remaining > 0 ? Math.ceil(g.remaining / total) : null,
    })),
    problems,
  };
}

export function computeInsights(input: InsightInput): Insights {
  const { currentMonth, daysElapsed, daysInMonth } = input;
  const previous = [3, 2, 1].map((n) => monthBefore(currentMonth, n)); // oldest first
  const lastMonth = previous[2];

  const amount = (month: string, key: string) =>
    input.spend.filter((s) => s.month === month && s.category === key).reduce((sum, s) => sum + s.amount, 0);

  // Averages only cover full months from the first one that has any spending at all.
  const firstWithSpend = previous.findIndex((m) => input.spend.some((s) => s.month === m && s.amount > 0));
  const history = firstWithSpend === -1 ? [] : previous.slice(firstWithSpend);
  const historyMonths = history.length;

  const names = [...new Set(input.spend.map((s) => s.category))];
  const idByName = new Map(input.spend.map((s) => [s.category, s.categoryId]));
  const budgetById = new Map(input.budgets.map((b) => [b.categoryId, b]));

  const rows = names.map((name) => {
    const total = history.reduce((sum, m) => sum + amount(m, name), 0);
    const average = historyMonths > 0 ? total / historyMonths : 0;
    return { name, average, last: amount(lastMonth, name), now: amount(currentMonth, name) };
  });
  const averageMonthlySpend = rows.reduce((sum, r) => sum + r.average, 0);

  const categories: CategoryInsight[] = rows
    .filter((r) => r.average > 0 || r.now > 0)
    .map((r) => {
      let trend: Trend | null = null;
      if (historyMonths >= 2) {
        const earlier = history.slice(0, -1);
        const earlierAvg = earlier.reduce((sum, m) => sum + amount(m, r.name), 0) / earlier.length;
        const change = r.last - earlierAvg;
        const noticeable = Math.abs(change) >= Math.max(earlierAvg * TREND_RATIO, averageMonthlySpend * TREND_MIN_SHARE);
        if (earlierAvg === 0 && r.last > 0) trend = r.last >= averageMonthlySpend * TREND_MIN_SHARE ? "new" : "steady";
        else if (!noticeable) trend = "steady";
        else trend = change > 0 ? "rising" : "falling";
      }
      const categoryId = idByName.get(r.name) ?? null;
      const budget = categoryId !== null ? budgetById.get(categoryId) : undefined;
      return {
        category: r.name,
        averagePerMonth: round2(r.average),
        lastMonth: round2(r.last),
        thisMonthSoFar: round2(r.now),
        projectedThisMonth:
          daysElapsed >= MIN_DAYS_FOR_PROJECTION ? round2((r.now / daysElapsed) * daysInMonth) : null,
        trend,
        budget: budget ? { limit: budget.limit, spent: budget.spent, over: budget.spent > budget.limit } : null,
      };
    })
    .sort(
      // Biggest first, by the larger of the usual month and this month so far, so a new big expense is not buried.
      (a, b) => Math.max(b.averagePerMonth, b.thisMonthSoFar) - Math.max(a.averagePerMonth, a.thisMonthSoFar)
    )
    .slice(0, MAX_CATEGORIES);

  const recurringExpenses = [...input.recurring].sort((a, b) => b.monthly - a.monthly);

  const notes: string[] = [];
  if (historyMonths === 0) notes.push("There is no spending in the previous three months, so there are no averages or trends yet.");
  else if (historyMonths === 1) notes.push("Only one full month of history: averages are that month, and there are no trends.");
  const uncategorized = rows.find((r) => r.name === "Uncategorized");
  if (uncategorized && averageMonthlySpend > 0 && uncategorized.average / averageMonthlySpend > UNCATEGORIZED_WARN_SHARE) {
    notes.push(
      `${Math.round((uncategorized.average / averageMonthlySpend) * 100)}% of spending has no category, so the category figures understate some areas.`
    );
  }
  if (input.unconverted.length > 0) {
    notes.push(`Spending in ${input.unconverted.join(", ")} could not be converted and is not included.`);
  }

  return {
    currentMonth,
    daysElapsed,
    daysInMonth,
    historyMonths,
    averageMonthlySpend: round2(averageMonthlySpend),
    spentThisMonthSoFar: round2(rows.reduce((sum, r) => sum + r.now, 0)),
    categories,
    recurringExpenses: {
      totalMonthly: round2(recurringExpenses.reduce((sum, s) => sum + s.monthly, 0)),
      items: recurringExpenses.slice(0, MAX_RECURRING),
    },
    overBudget: input.budgets
      .filter((b) => b.spent > b.limit)
      .map((b) => ({ category: b.category, limit: b.limit, spent: b.spent })),
    goals: input.goals,
    ...(input.cuts && input.cuts.length > 0
      ? { whatIf: computeWhatIf(input.cuts, rows.map((r) => ({ name: r.name, average: r.average })), recurringExpenses, input.goals) }
      : {}),
    notes,
  };
}
