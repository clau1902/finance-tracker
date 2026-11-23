import { describe, it, expect } from "vitest";
import { transactionSchema, transactionPatchSchema, budgetSchema, accountSchema, hasAtMostTwoDecimals } from "@/lib/validate";
import { categoryFitsType, categoryMismatchMessage } from "@/lib/transaction-rules";

const tx = (amount: number) => ({ description: "x", amount, type: "expense" as const, accountId: 1, date: "2026-11-23" });

describe("amounts are limited to 2 decimal places", () => {
  it("accepts ordinary money values, including ones that are inexact in floating point", () => {
    for (const a of [0.01, 1, 12.5, 23.45, 0.1 + 0.2 - 0.2, 1234567.89, 19.99, 4.35, 8.2]) {
      expect(hasAtMostTwoDecimals(a), String(a)).toBe(true);
    }
  });

  it("rejects fractions of a cent", () => {
    for (const a of [0.005, 1.234, 10.001, 99.999]) expect(hasAtMostTwoDecimals(a), String(a)).toBe(false);
  });

  it("is enforced on new and edited transactions", () => {
    expect(transactionSchema.safeParse(tx(23.45)).success).toBe(true);
    expect(transactionSchema.safeParse(tx(0.005)).success).toBe(false);
    expect(transactionPatchSchema.safeParse({ amount: 1.234 }).success).toBe(false);
    expect(transactionPatchSchema.safeParse({ amount: 1.23 }).success).toBe(true);
  });

  it("is enforced on budgets and opening balances", () => {
    expect(budgetSchema.safeParse({ categoryId: 1, amount: 100.555, month: 1, year: 2026 }).success).toBe(false);
    expect(budgetSchema.safeParse({ categoryId: 1, amount: 100.5, month: 1, year: 2026 }).success).toBe(true);
    expect(accountSchema.safeParse({ name: "a", type: "checking", balance: -10.001 }).success).toBe(false);
    expect(accountSchema.safeParse({ name: "a", type: "checking", balance: -10.01 }).success).toBe(true);
  });

  it("explains what is wrong", () => {
    const r = transactionSchema.safeParse(tx(0.005));
    expect(JSON.stringify(r.success ? "" : r.error.flatten().fieldErrors)).toContain("at most 2 decimal places");
  });

  it("still rejects zero and negative transaction amounts", () => {
    expect(transactionSchema.safeParse(tx(0)).success).toBe(false);
    expect(transactionSchema.safeParse(tx(-5)).success).toBe(false);
  });
});

describe("categoryFitsType", () => {
  it("matches income to income and expense to expense", () => {
    expect(categoryFitsType({ type: "income", name: "Salary" }, "income")).toBe(true);
    expect(categoryFitsType({ type: "expense", name: "Rent" }, "expense")).toBe(true);
    expect(categoryFitsType({ type: "income", name: "Salary" }, "expense")).toBe(false);
    expect(categoryFitsType({ type: "expense", name: "Rent" }, "income")).toBe(false);
  });

  it("lets transfers and Uncategorized through", () => {
    expect(categoryFitsType({ type: "income", name: "Salary" }, "transfer")).toBe(true);
    expect(categoryFitsType({ type: "expense", name: "Uncategorized" }, "income")).toBe(true);
    expect(categoryFitsType({ type: "expense", name: "UNCATEGORIZED" }, "income")).toBe(true);
  });
});

describe("categoryMismatchMessage", () => {
  it("uses the right article", () => {
    expect(categoryMismatchMessage({ type: "income", name: "Salary" }, "expense")).toBe('"Salary" is an income category and cannot be used on an expense transaction');
    expect(categoryMismatchMessage({ type: "expense", name: "Rent" }, "income")).toBe('"Rent" is an expense category and cannot be used on an income transaction');
    expect(categoryMismatchMessage({ type: "income", name: "X" }, "transfer")).toBe('"X" is an income category and cannot be used on a transfer transaction');
  });
});
