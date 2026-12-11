// @vitest-environment node
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { resolveChanges, type Known } from "@/lib/chat-proposals";

const known: Known = {
  categories: [
    { id: 1, name: "Groceries", type: "expense" },
    { id: 2, name: "Dining Out", type: "expense" },
    { id: 3, name: "Salary", type: "income" },
    { id: 4, name: "Uncategorized", type: "expense" },
  ],
  uncategorized: [
    { description: "MERCADONA VALENCIA 0123" },
    { description: "MERCADONA VALENCIA 0456" },
    { description: "CAFE LUNA" },
  ],
  budgetedCategoryIds: [2],
  accounts: [
    { id: 10, name: "Main", type: "checking", currency: "EUR", balance: 1000 },
    { id: 11, name: "Visa", type: "credit", currency: "EUR", balance: -200 },
  ],
  mainCurrency: "EUR",
  month: 11,
  year: 2026,
  today: "2026-11-12",
};

describe("resolveChanges: categorize", () => {
  it("counts the merchant's uncategorized expenses and names the category", () => {
    const { proposals, problems } = resolveChanges([{ kind: "categorize", merchant: "mercadona", category: "groceries" }], known);
    expect(problems).toEqual([]);
    expect(proposals).toEqual([
      expect.objectContaining({ kind: "categorize", categoryId: 1, categoryName: "Groceries", transactionCount: 2, label: "MERCADONA VALENCIA 0123" }),
    ]);
  });

  it("reports an unknown category with the real ones, and never offers Uncategorized or income categories", () => {
    const r = resolveChanges(
      [
        { kind: "categorize", merchant: "CAFE LUNA", category: "Restaurants" },
        { kind: "categorize", merchant: "CAFE LUNA", category: "Uncategorized" },
        { kind: "categorize", merchant: "CAFE LUNA", category: "Salary" },
      ],
      known
    );
    expect(r.proposals).toEqual([]);
    expect(r.problems[0]).toContain("Groceries, Dining Out");
    expect(r.problems[0]).not.toContain("Salary");
    expect(r.problems[1]).toMatch(/no category called "Uncategorized"/);
    expect(r.problems[2]).toMatch(/income category/);
  });

  it("accepts a short merchant name when only one merchant starts that way, and asks when several do", () => {
    const two: Known = { ...known, uncategorized: [...known.uncategorized, { description: "MERCADONA MADRID 77" }] };
    const short = resolveChanges([{ kind: "categorize", merchant: "Cafe", category: "Dining Out" }], known);
    expect(short.proposals).toEqual([expect.objectContaining({ label: "CAFE LUNA", transactionCount: 1 })]);
    const ambiguous = resolveChanges([{ kind: "categorize", merchant: "Mercadona", category: "Groceries" }], two);
    expect(ambiguous.proposals).toEqual([]);
    expect(ambiguous.problems[0]).toMatch(/more than one merchant \(mercadona valencia, mercadona madrid\)/);
  });

  it("reports a merchant with nothing to file", () => {
    const r = resolveChanges([{ kind: "categorize", merchant: "ZARA", category: "Groceries" }], known);
    expect(r.proposals).toEqual([]);
    expect(r.problems).toEqual(['There are no uncategorized expenses for "ZARA".']);
  });
});

describe("resolveChanges: budget", () => {
  it("proposes a budget for this month in the main currency", () => {
    const { proposals } = resolveChanges([{ kind: "budget", category: "Groceries", monthlyLimit: 250.456 }], known);
    expect(proposals).toEqual([{ kind: "budget", categoryId: 1, categoryName: "Groceries", amount: 250.46, month: 11, year: 2026, currency: "EUR" }]);
  });

  it("does not propose a second budget for a category, or one for income", () => {
    const r = resolveChanges(
      [
        { kind: "budget", category: "Dining Out", monthlyLimit: 100 },
        { kind: "budget", category: "Salary", monthlyLimit: 100 },
      ],
      known
    );
    expect(r.proposals).toEqual([]);
    expect(r.problems[0]).toMatch(/already has a budget/);
    expect(r.problems[1]).toMatch(/income category/);
  });
});

describe("resolveChanges: goal", () => {
  it("works out the monthly amount from the deadline, counting only new savings", () => {
    const { proposals, problems } = resolveChanges(
      [{ kind: "goal", name: "Holiday", account: "main", targetAmount: 1000, deadline: "2027-05-12" }],
      known
    );
    expect(problems).toEqual([]);
    expect(proposals).toEqual([
      expect.objectContaining({ kind: "goal", accountId: 10, accountName: "Main", currency: "EUR", targetAmount: 1000, deadline: "2027-05-12" }),
    ]);
    const monthly = (proposals[0] as { monthlyNeeded: number }).monthlyNeeded;
    expect(monthly).toBeGreaterThan(100);
    expect(monthly).toBeLessThan(250);
  });

  it("allows a goal without a deadline, with no monthly figure", () => {
    const { proposals } = resolveChanges([{ kind: "goal", name: "Buffer", account: "Main", targetAmount: 500 }], known);
    expect(proposals[0]).toMatchObject({ deadline: null, monthlyNeeded: null });
  });

  it("refuses past or impossible deadlines, credit accounts and unknown accounts", () => {
    const r = resolveChanges(
      [
        { kind: "goal", name: "A", account: "Main", targetAmount: 100, deadline: "2026-11-11" },
        { kind: "goal", name: "B", account: "Main", targetAmount: 100, deadline: "2027-02-30" },
        { kind: "goal", name: "C", account: "Visa", targetAmount: 100 },
        { kind: "goal", name: "D", account: "Nowhere", targetAmount: 100 },
      ],
      known
    );
    expect(r.proposals).toEqual([]);
    expect(r.problems[0]).toMatch(/deadline/);
    expect(r.problems[1]).toMatch(/deadline/);
    expect(r.problems[2]).toContain("Accounts: Main.");
    expect(r.problems[3]).toContain("Accounts: Main.");
  });
});

describe("goal account names shown to the model", () => {
  it.each([["Holiday  Savings", "Holiday Savings"], ["owner@example.com", "[email]"]])(
    "resolves %s through its displayed name and refuses ambiguous matches", (name, display) => {
      const account = { ...known.accounts[0], name };
      const change = { kind: "goal" as const, name: "Buffer", account: display, targetAmount: 500 };
      expect(resolveChanges([change], { ...known, accounts: [account] }).proposals[0]).toMatchObject({ accountId: account.id });
      expect(resolveChanges([change], { ...known, accounts: [account, { ...account, id: 22 }] }).proposals).toEqual([]);
    }
  );
});

it("uses the displayed category and refuses colliding names for budgets and categorization", () => {
  const category = { id: 8, type: "expense", name: "Pet  Care" };
  const data = { ...known, categories: [category] };
  const changes = [
    { kind: "budget" as const, category: "Pet Care", monthlyLimit: 80 },
    { kind: "categorize" as const, category: "Pet Care", merchant: "Mercadona" },
  ];
  expect(resolveChanges(changes, data).proposals).toHaveLength(2);
  expect(resolveChanges(changes, { ...data, categories: [category, { ...category, id: 9, name: "Pet Care" }] }).proposals).toEqual([]);
});

it("resolves a cleaned merchant to its original description only when unique", () => {
  const changes = [{ kind: "categorize" as const, category: "Groceries", merchant: "Shop [email]" }];
  const uncategorized = [{ description: "Shop alice@example.com" }];
  expect(resolveChanges(changes, { ...known, uncategorized }).proposals[0]).toMatchObject({ label: uncategorized[0].description });
  expect(resolveChanges(changes, { ...known, uncategorized: [...uncategorized, { description: "Shop bob@example.com" }] }).proposals).toEqual([]);
});

it.each(["Shop Alice Market", "Shop Alice Florist"])("refuses a displayed merchant whose stored key also covers %s", description => {
  const uncategorized = [{ description: "Shop alice@example.com" }, { description }];
  for (const merchant of ["Shop [email]", "Shop Alice"]) {
    const result = resolveChanges([{ kind: "categorize", merchant, category: "Groceries" }], { ...known, uncategorized });
    expect(result.proposals).toEqual([]);
    expect(result.problems[0]).toContain("Choose the transactions");
  }
});

it("accepts the merchant label from a spending total only when it identifies one group", () => {
  const changes = [{ kind: "categorize" as const, category: "Groceries", merchant: "ACME" }];
  const uncategorized = [{ description: "612345678 ACME" }];
  expect(resolveChanges(changes, { ...known, uncategorized }).proposals[0]).toMatchObject({ label: uncategorized[0].description, transactionCount: 1 });
  expect(resolveChanges(changes, { ...known, uncategorized: [...uncategorized, { description: "ACME" }] }).proposals).toEqual([]);
});

it.each(["Family  Meals", "Rent 699999999"])("resolves literal %s for budgets, merchant categorization and goals", name => {
  const category = { id: 8, type: "expense", name };
  const account = { ...known.accounts[0], name };
  const result = resolveChanges([
    { kind: "budget", category: name, monthlyLimit: 80 },
    { kind: "categorize", category: name, merchant: "Mercadona" },
    { kind: "goal", account: name, name: "Buffer", targetAmount: 500 },
  ], { ...known, categories: [category], accounts: [account] });
  expect(result.problems).toEqual([]);
  expect(result.proposals).toMatchObject([{ categoryId: 8 }, { categoryId: 8 }, { accountId: account.id }]);
});
