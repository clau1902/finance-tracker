// @vitest-environment node
import { describe, it, expect } from "vitest";
import { assembleExport } from "@/lib/user-export";

const NOW = new Date("2026-11-25T10:00:00.000Z");
const created = new Date("2026-01-02T03:04:05.000Z");

const src = {
  // Rows deliberately carry things that must never be exported.
  user: { name: "Ana", email: "ana@example.com", currency: "EUR", createdAt: created, password: "$2a$12$HASH", id: 7 },
  accounts: [
    { id: 1, userId: 7, name: "Main", type: "checking", balance: "1250.50", currency: "EUR", retired: false, externalAccountId: null, lastSyncedAt: null, createdAt: created },
    { id: 2, userId: 7, name: "Bank", type: "savings", balance: "-20.00", currency: "EUR", retired: true, externalAccountId: "tl-1", externalAccessToken: "SECRET-ACCESS", externalRefreshToken: "SECRET-REFRESH", lastSyncedAt: created, createdAt: created },
  ],
  categories: [{ id: 10, userId: 7, name: "Groceries", type: "expense", color: "#fff", icon: "cart" }],
  transactions: [
    { id: 100, userId: 7, description: "Mercadona", amount: "42.10", type: "expense", categoryId: 10, accountId: 1, date: created, notes: "weekly", createdAt: created, externalId: null },
    { id: 101, userId: 7, description: "Mystery", amount: "5.00", type: "expense", categoryId: null, accountId: 2, date: created, notes: null, createdAt: created, externalId: "ext-9" },
  ],
  budgets: [{ id: 5, userId: 7, categoryId: 10, month: 11, year: 2026, amount: "300.00", createdAt: created }],
  goals: [{ id: 3, userId: 7, accountId: 2, name: "Trip", targetAmount: "1000.00", startingBalance: "100.00", deadline: "2027-06-30", createdAt: created }],
  rules: [{ id: 1, userId: 7, merchantKey: "mercadona", categoryId: 10, createdAt: created }],
  aiUsage: [{ id: 1, userId: 7, createdAt: created, model: "claude-sonnet-4-6", messageCount: 3, steps: 2, inputTokens: 5000, outputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 0, tools: "getSpendingTotal,getSafeToSpend", durationMs: 4200 }],
};

describe("assembleExport", () => {
  const out = assembleExport(src, NOW);

  it("never includes the password hash or bank tokens", () => {
    const text = JSON.stringify(out);
    for (const secret of ["$2a$12$HASH", "SECRET-ACCESS", "SECRET-REFRESH"]) {
      expect(text, secret).not.toContain(secret);
    }
    // No field with a secret's name either (the explanatory note may use the word).
    for (const field of ["password", "externalAccessToken", "externalRefreshToken", "userId"]) {
      expect(text, field).not.toContain(`"${field}":`);
    }
  });

  it("describes the user and the export", () => {
    expect(out).toMatchObject({ format: "financetrack-export", version: 1, exportedAt: "2026-11-25T10:00:00.000Z" });
    expect(out.user).toEqual({ name: "Ana", email: "ana@example.com", mainCurrency: "EUR", createdAt: "2026-01-02T03:04:05.000Z" });
  });

  it("gives numbers as numbers and dates as ISO text", () => {
    expect(out.accounts[0]).toMatchObject({ balance: 1250.5, createdAt: "2026-01-02T03:04:05.000Z", bankConnected: false, retired: false });
    expect(out.accounts[1]).toMatchObject({ balance: -20, bankConnected: true, retired: true, lastSyncedAt: "2026-01-02T03:04:05.000Z" });
    expect(out.transactions[0]).toMatchObject({ amount: 42.1, date: "2026-01-02T03:04:05.000Z" });
  });

  it("names accounts and categories next to their ids, and copes with missing ones", () => {
    expect(out.transactions[0]).toMatchObject({ account: "Main", category: "Groceries", notes: "weekly", importedFromBank: false });
    expect(out.transactions[1]).toMatchObject({ account: "Bank", category: null, categoryId: null, notes: null, importedFromBank: true });
    expect(out.budgets[0]).toEqual({ id: 5, category: "Groceries", categoryId: 10, month: 11, year: 2026, amount: 300 });
    expect(out.merchantRules).toEqual([{ merchant: "mercadona", category: "Groceries" }]);
  });

  it("includes savings goals with their account and deadline", () => {
    expect(out.savingsGoals[0]).toMatchObject({ name: "Trip", account: "Bank", targetAmount: 1000, startingBalance: 100, deadline: "2027-06-30" });
  });

  it("includes how big each assistant question was, and nothing the user typed", () => {
    expect(out.aiAssistantUsage).toEqual([
      { at: "2026-01-02T03:04:05.000Z", model: "claude-sonnet-4-6", messages: 3, steps: 2, inputTokens: 5000, outputTokens: 300, lookups: ["getSpendingTotal", "getSafeToSpend"] },
    ]);
  });

  it("works for someone with no data at all", () => {
    const empty = assembleExport({ ...src, accounts: [], categories: [], transactions: [], budgets: [], goals: [], rules: [], aiUsage: [] }, NOW);
    expect(empty.transactions).toEqual([]);
    expect(empty.savingsGoals).toEqual([]);
  });

  it("is plain JSON that survives a round trip", () => {
    expect(JSON.parse(JSON.stringify(out))).toEqual(out);
  });
});
