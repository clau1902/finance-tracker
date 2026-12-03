import { describe, it, expect } from "vitest";
import { computeNetWorth, type Account } from "@/lib/accounts-view";

const a = (id: number, balance: string, currency = "EUR", over: Partial<Account> = {}): Account => ({
  id, name: `A${id}`, type: "checking", balance, currency, color: "#000", createdAt: "2026-01-01", retired: false, ...over,
});

describe("computeNetWorth", () => {
  it("splits assets and liabilities and adds them up", () => {
    const n = computeNetWorth([a(1, "1000"), a(2, "-250"), a(3, "0")]);
    expect(n).toMatchObject({ primaryCurrency: "EUR", assets: 1000, liabilities: -250, net: 750, multipleCurrencies: false });
  });

  it("keeps currencies apart and picks the one with most accounts as primary", () => {
    const n = computeNetWorth([a(1, "100"), a(2, "50", "USD"), a(3, "25", "USD")]);
    expect(n.multipleCurrencies).toBe(true);
    expect(n.byCurrency).toEqual({ EUR: { assets: 100, liabilities: 0, net: 100 }, USD: { assets: 75, liabilities: 0, net: 75 } });
    expect(n.primaryCurrency).toBe("USD");
    expect(n.net).toBe(75);
  });

  it("is zero, in USD, with no accounts", () => {
    expect(computeNetWorth([])).toMatchObject({ primaryCurrency: "USD", assets: 0, liabilities: 0, net: 0, currencies: [] });
  });
});
