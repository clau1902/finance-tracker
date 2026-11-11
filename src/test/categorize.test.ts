import { describe, it, expect } from "vitest";
import { suggestCategory, looksLikeTransfer, merchantKey } from "@/lib/categorize";

const expense = (description: string, extra = {}) =>
  suggestCategory({ description, direction: "expense", ...extra });
const income = (description: string, extra = {}) =>
  suggestCategory({ description, direction: "income", ...extra });

describe("suggestCategory: expenses by keyword", () => {
  it.each([
    ["MERCADONA 0123 MADRID", "Groceries"],
    ["CARREFOUR EXPRESS", "Groceries"],
    ["Glovo Barcelona", "Dining Out"],
    ["UBER EATS", "Dining Out"],
    ["UBER *TRIP", "Transport"],
    ["RENFE VIAJEROS", "Transport"],
    ["REPSOL ESTACION", "Transport"],
    ["NETFLIX.COM", "Subscriptions"],
    ["Spotify AB", "Subscriptions"],
    ["AMAZON PRIME VIDEO", "Subscriptions"],
    ["AMZN Mktp ES", "Shopping"],
    ["IBERDROLA CLIENTES", "Utilities"],
    ["FARMACIA LOPEZ", "Healthcare"],
    ["CINESA PARQUESUR", "Entertainment"],
    ["ALQUILER PISO ENERO", "Rent"],
  ])("%s -> %s", (description, expected) => {
    expect(expense(description)).toBe(expected);
  });

  it("uses the merchant name as well as the description", () => {
    expect(expense("CARD PAYMENT 8841", { merchantName: "Lidl" })).toBe("Groceries");
  });

  it("returns null for an unknown merchant", () => {
    expect(expense("PAGO TARJETA XYZ SL")).toBeNull();
  });
});

describe("suggestCategory: income", () => {
  it("recognises salary, freelance and investment income", () => {
    expect(income("NOMINA EMPRESA SA")).toBe("Salary");
    expect(income("Payroll ACME")).toBe("Salary");
    expect(income("FACTURA 2026-14")).toBe("Freelance");
    expect(income("DIVIDENDO ACCIONES")).toBe("Investments");
  });

  it("does not apply expense rules to income", () => {
    expect(income("Reembolso MERCADONA")).toBeNull();
  });
});

describe("suggestCategory: bank classification fallback", () => {
  it("is used when no keyword matches", () => {
    expect(expense("PAGO XYZ", { classification: ["Entertainment", "Cinema"] })).toBe("Entertainment");
    expect(expense("PAGO XYZ", { classification: ["Bills and Utilities"] })).toBe("Utilities");
  });

  it("keywords take precedence over the bank's classification", () => {
    expect(expense("MERCADONA", { classification: ["Shopping"] })).toBe("Groceries");
  });

  it("is ignored when empty", () => {
    expect(expense("PAGO XYZ", { classification: [] })).toBeNull();
    expect(expense("PAGO XYZ", { classification: null })).toBeNull();
  });
});

describe("looksLikeTransfer", () => {
  it("detects transfer wording", () => {
    expect(looksLikeTransfer("Transfer to savings")).toBe(true);
    expect(looksLikeTransfer("TRF. CUENTA PROPIA")).toBe(true);
    expect(looksLikeTransfer("Mercadona")).toBe(false);
  });
});

describe("merchantKey", () => {
  it("ignores card numbers, digits, case and accents", () => {
    expect(merchantKey("MERCADONA 0123 MADRID")).toBe("mercadona madrid");
    expect(merchantKey("Mercadona 9999 madrid")).toBe("mercadona madrid");
    expect(merchantKey("CAFÉ Central")).toBe(merchantKey("cafe central"));
  });

  it("skips generic bank prefixes", () => {
    expect(merchantKey("PAGO TARJETA MERCADONA MADRID")).toBe("mercadona madrid");
    expect(merchantKey("Card payment Lidl")).toBe("lidl");
  });

  it("keeps only the first two meaningful words", () => {
    expect(merchantKey("Lidl Supermercados SA Madrid")).toBe("lidl supermercados");
  });

  it("keeps different merchants apart (precision over recall)", () => {
    expect(merchantKey("UBER EATS")).not.toBe(merchantKey("UBER TRIP"));
    // known limitation: the same chain in another city gets a different key
    expect(merchantKey("MERCADONA SEVILLA")).not.toBe(merchantKey("MERCADONA MADRID"));
  });

  it("returns an empty key when nothing usable remains", () => {
    expect(merchantKey("12 34 56")).toBe("");
    expect(merchantKey("PAGO TARJETA")).toBe("");
  });
});
