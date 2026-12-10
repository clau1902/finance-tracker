import { describe, it, expect } from "vitest";
import { computeWhatIf, computeInsights, monthBefore, type InsightInput } from "@/lib/spending-insights";

const base: InsightInput = {
  currentMonth: "2026-11",
  daysElapsed: 10,
  daysInMonth: 30,
  spend: [],
  budgets: [],
  recurring: [],
  goals: [],
  unconverted: [],
};
const s = (month: string, category: string, amount: number, categoryId: number | null = 1) => ({ month, category, amount, categoryId });
const find = (i: ReturnType<typeof computeInsights>, name: string) => i.categories.find((c) => c.category === name)!;

describe("monthBefore", () => {
  it("steps back across a year boundary", () => {
    expect(monthBefore("2026-11", 1)).toBe("2026-10");
    expect(monthBefore("2026-01", 1)).toBe("2025-12");
    expect(monthBefore("2026-02", 3)).toBe("2025-11");
  });
});

describe("computeInsights", () => {
  const full = {
    ...base,
    spend: [
      s("2026-08", "Dining Out", 100, 2), s("2026-09", "Dining Out", 100, 2), s("2026-10", "Dining Out", 220, 2), s("2026-11", "Dining Out", 90, 2),
      s("2026-08", "Rent", 800, 3), s("2026-09", "Rent", 800, 3), s("2026-10", "Rent", 800, 3), s("2026-11", "Rent", 800, 3),
    ],
  };

  it("averages the full months and leaves the month in progress out of the average", () => {
    const i = computeInsights(full);
    expect(i.historyMonths).toBe(3);
    expect(find(i, "Dining Out").averagePerMonth).toBe(140);
    expect(find(i, "Dining Out").lastMonth).toBe(220);
    expect(find(i, "Dining Out").thisMonthSoFar).toBe(90);
    expect(i.averageMonthlySpend).toBe(940);
    expect(i.spentThisMonthSoFar).toBe(890);
  });

  it("sorts by what is spent most and flags what is growing", () => {
    const i = computeInsights(full);
    expect(i.categories.map((c) => c.category)).toEqual(["Rent", "Dining Out"]);
    expect(find(i, "Dining Out").trend).toBe("rising"); // 220 against an earlier average of 100
    expect(find(i, "Rent").trend).toBe("steady");
  });

  it("does not bury a big expense that only appeared this month", () => {
    const i = computeInsights({
      ...base,
      spend: [s("2026-09", "Rent", 100, 3), s("2026-10", "Rent", 100, 3), s("2026-11", "Shopping", 400, 7)],
    });
    expect(i.categories.map((c) => c.category)).toEqual(["Shopping", "Rent"]);
  });

  it("flags a falling category and a category that is new", () => {
    const i = computeInsights({
      ...base,
      spend: [
        s("2026-08", "Fuel", 300, 4), s("2026-09", "Fuel", 300, 4), s("2026-10", "Fuel", 100, 4),
        s("2026-08", "Rent", 900, 3), s("2026-09", "Rent", 900, 3), s("2026-10", "Rent", 900, 3),
        s("2026-10", "Gym", 400, 5),
      ],
    });
    expect(find(i, "Fuel").trend).toBe("falling");
    expect(find(i, "Gym").trend).toBe("new");
  });

  it("ignores tiny changes in small categories", () => {
    const i = computeInsights({
      ...base,
      spend: [
        s("2026-09", "Rent", 2000, 3), s("2026-10", "Rent", 2000, 3),
        s("2026-09", "Coffee", 2, 6), s("2026-10", "Coffee", 6, 6), // triples, but trivial
      ],
    });
    expect(find(i, "Coffee").trend).toBe("steady");
  });

  it("projects this month only after a few days", () => {
    expect(find(computeInsights(full), "Dining Out").projectedThisMonth).toBe(270); // 90 in 10 of 30 days
    expect(find(computeInsights({ ...full, daysElapsed: 3 }), "Dining Out").projectedThisMonth).toBeNull();
  });

  it("starts averaging at the first month with spending, not at three months ago", () => {
    const i = computeInsights({ ...base, spend: [s("2026-09", "Rent", 800, 3), s("2026-10", "Rent", 800, 3)] });
    expect(i.historyMonths).toBe(2);
    expect(find(i, "Rent").averagePerMonth).toBe(800);
  });

  it("says so, and gives no trends, with one month of history", () => {
    const i = computeInsights({ ...base, spend: [s("2026-10", "Rent", 800, 3)] });
    expect(i.historyMonths).toBe(1);
    expect(find(i, "Rent").trend).toBeNull();
    expect(i.notes.join(" ")).toContain("one full month");
  });

  it("says so when there is no history, and still reports this month", () => {
    const i = computeInsights({ ...base, spend: [s("2026-11", "Rent", 800, 3)] });
    expect(i.historyMonths).toBe(0);
    expect(find(i, "Rent")).toMatchObject({ averagePerMonth: 0, thisMonthSoFar: 800, trend: null });
    expect(i.notes.join(" ")).toContain("no spending in the previous three months");
  });

  it("handles no spending at all", () => {
    const i = computeInsights(base);
    expect(i).toMatchObject({ historyMonths: 0, averageMonthlySpend: 0, spentThisMonthSoFar: 0, categories: [] });
  });

  it("warns when a large share has no category", () => {
    const i = computeInsights({
      ...base,
      spend: [s("2026-09", "Uncategorized", 600, null), s("2026-10", "Uncategorized", 600, null), s("2026-09", "Rent", 400, 3), s("2026-10", "Rent", 400, 3)],
    });
    expect(i.notes.join(" ")).toContain("60% of spending has no category");
  });

  it("does not warn about a small uncategorized share", () => {
    const i = computeInsights({
      ...base,
      spend: [s("2026-09", "Uncategorized", 50, null), s("2026-10", "Uncategorized", 50, null), s("2026-09", "Rent", 800, 3), s("2026-10", "Rent", 800, 3)],
    });
    expect(i.notes).toEqual([]);
  });

  it("attaches budgets and lists what is over", () => {
    const i = computeInsights({
      ...full,
      budgets: [
        { categoryId: 2, category: "Dining Out", limit: 80, spent: 90 },
        { categoryId: 3, category: "Rent", limit: 900, spent: 800 },
      ],
    });
    expect(find(i, "Dining Out").budget).toEqual({ limit: 80, spent: 90, over: true });
    expect(find(i, "Rent").budget?.over).toBe(false);
    expect(i.overBudget).toEqual([{ category: "Dining Out", limit: 80, spent: 90 }]);
  });

  it("totals recurring expenses, biggest first, and reports unconverted currencies", () => {
    const i = computeInsights({
      ...base,
      recurring: [
        { name: "Netflix", monthly: 12.99, category: "Subscriptions", frequency: "monthly" },
        { name: "Gym", monthly: 40, category: null, frequency: "monthly" },
      ],
      unconverted: ["TRY"],
    });
    expect(i.recurringExpenses.items.map((x) => x.name)).toEqual(["Gym", "Netflix"]);
    expect(i.recurringExpenses.totalMonthly).toBe(52.99);
    expect(i.notes.join(" ")).toContain("TRY");
  });

  it("keeps only the biggest categories", () => {
    const spend = Array.from({ length: 14 }, (_, n) => s("2026-10", `Cat ${n}`, 100 + n, n + 1));
    expect(computeInsights({ ...base, spend }).categories).toHaveLength(10);
  });

  it("passes goals through", () => {
    const goals = [{ name: "Holiday", currency: "EUR", remaining: 900, monthlyNeeded: 150, status: "behind", deadline: "2027-06-01" }];
    expect(computeInsights({ ...base, goals }).goals).toEqual(goals);
  });
});

describe("computeInsights: what if", () => {
  const input: InsightInput = {
    ...base,
    spend: [
      s("2026-08", "Dining Out", 100, 2), s("2026-09", "Dining Out", 100, 2), s("2026-10", "Dining Out", 220, 2),
      s("2026-08", "Subscriptions", 30, 4), s("2026-09", "Subscriptions", 30, 4), s("2026-10", "Subscriptions", 30, 4),
    ],
    recurring: [
      { name: "Netflix", monthly: 12.99, category: "Subscriptions", frequency: "monthly" },
      { name: "Gym", monthly: 20, category: "Subscriptions", frequency: "monthly" },
      { name: "Gym Plus", monthly: 5, category: null, frequency: "monthly" },
    ],
    goals: [
      { name: "Holiday", currency: "EUR", remaining: 600, monthlyNeeded: 150, status: "behind", deadline: "2027-03-01" },
      { name: "Buffer", currency: "EUR", remaining: 0, monthlyNeeded: null, status: "on_track", deadline: null },
    ],
  };
  const whatIf = (cuts: NonNullable<InsightInput["cuts"]>) => computeInsights({ ...input, cuts }).whatIf!;

  it("is left out unless asked for", () => {
    expect(computeInsights(input).whatIf).toBeUndefined();
  });

  it("works out a percentage cut from the usual monthly amount, per month and per year", () => {
    const w = whatIf([{ kind: "category", category: "dining out", percent: 25 }]); // usual 140
    expect(w.cuts).toEqual([{ description: "Spend 25% less on Dining Out", monthlySaving: 35 }]);
    expect(w.totalMonthlySaving).toBe(35);
    expect(w.totalYearlySaving).toBe(420);
  });

  it("cannot save more than is usually spent", () => {
    expect(whatIf([{ kind: "category", category: "Dining Out", amountPerMonth: 500 }]).totalMonthlySaving).toBe(140);
  });

  it("says what a goal needs and how long it would take with the saving", () => {
    const w = whatIf([{ kind: "category", category: "Dining Out", amountPerMonth: 100 }]);
    expect(w.goals[0]).toEqual({ name: "Holiday", monthlyNeeded: 150, savingCoversPercent: 67, monthsToFinish: 6 });
    expect(w.goals[1]).toEqual({ name: "Buffer", monthlyNeeded: null, savingCoversPercent: null, monthsToFinish: null });
  });

  it("cancels a recurring payment by name, and does not count it twice with its category", () => {
    const w = whatIf([
      { kind: "recurring", name: "netflix" },
      { kind: "category", category: "Subscriptions", percent: 100 },
    ]);
    expect(w.cuts.map((c) => c.monthlySaving)).toEqual([12.99, 30]);
    expect(w.totalMonthlySaving).toBe(30); // Netflix is part of the 30 Subscriptions spending
    expect(w.problems[0]).toMatch(/overlap/);
  });

  it("asks for the full name when two payments match, and reports unknown things", () => {
    const w = whatIf([
      { kind: "recurring", name: "Gym" }, // exact name wins over "Gym Plus"
      { kind: "recurring", name: "Spotify" },
      { kind: "category", category: "Travel", percent: 10 },
      { kind: "category", category: "Dining Out" },
    ]);
    expect(w.cuts).toEqual([{ description: "Cancel Gym", monthlySaving: 20 }]);
    expect(w.problems[0]).toContain("Gym, Netflix, Gym Plus");
    expect(w.problems[1]).toContain("Categories with spending: Dining Out, Subscriptions");
    expect(w.problems[2]).toMatch(/either percent or amountPerMonth/);
    const ambiguous = whatIf([{ kind: "recurring", name: "Plus" }, { kind: "recurring", name: "g" }]);
    expect(ambiguous.cuts).toEqual([{ description: "Cancel Gym Plus", monthlySaving: 5 }]);
    expect(ambiguous.problems[0]).toMatch(/matches several/);
  });
});

it("resolves masked what-if names and refuses ambiguous matches", () => {
  const cuts = [{ kind: "category" as const, category: "Rent [phone]", percent: 20 },
    { kind: "recurring" as const, name: "Tutor [email]" }];
  const category = { name: "Rent 612345678", average: 100 };
  const payment = { name: "Tutor jane@example.com", monthly: 10, category: null, frequency: "monthly" };
  expect(computeWhatIf(cuts, [category], [payment], []).totalMonthlySaving).toBe(30);
  const ambiguous = computeWhatIf(cuts, [category, { ...category, name: "Rent 699999999" }],
    [payment, { ...payment, name: "Tutor pat@example.com" }], []);
  expect(ambiguous.totalMonthlySaving).toBe(0);
  expect(ambiguous.problems).toHaveLength(2);
});
