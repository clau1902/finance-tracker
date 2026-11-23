import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { RecurringContent } from "@/components/recurring-content";

const item = (over: object) => ({
  key: "k" + Math.random(), name: "Netflix", type: "expense", currency: "EUR", frequency: "monthly", amount: 12.99, amountVaries: false,
  categoryId: 1, categoryName: "Subscriptions", occurrences: 4, lastDate: "2026-11-05", nextDate: "2026-12-05", status: "on-track", ...over,
});
let payload: unknown;
let ok = true;

beforeEach(() => {
  ok = true;
  payload = { items: [], monthlyExpenses: {}, monthlyIncome: {} };
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok, json: async () => payload })));
});
afterEach(() => cleanup());

describe("Recurring page", () => {
  it("lists bills and income with their next date", async () => {
    payload = {
      items: [item({}), item({ name: "Nomina ACME", type: "income", amount: 2400, nextDate: "2026-12-02", categoryName: "Salary" })],
      monthlyExpenses: { EUR: 12.99 },
      monthlyIncome: { EUR: 2400 },
    };
    render(<RecurringContent />);
    const rows = await screen.findAllByTestId("recurring-row");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Netflix");
    expect(rows[0].textContent).toMatch(/12,99/);
    expect(rows[0].textContent).toMatch(/Every month/);
    expect(rows[0].textContent).toMatch(/next Dec 5/);
    expect(screen.getByTestId("monthly-income").textContent).toMatch(/2\.400,00/);
  });

  it("marks amounts that vary and payments that are late", async () => {
    payload = {
      items: [item({ name: "Iberdrola", amountVaries: true, amount: 66 }), item({ name: "Seguro", status: "late", nextDate: "2026-11-05" })],
      monthlyExpenses: {},
      monthlyIncome: {},
    };
    render(<RecurringContent />);
    const rows = await screen.findAllByTestId("recurring-row");
    expect(rows[0].textContent).toMatch(/about/);
    expect(screen.getByTestId("late").textContent).toMatch(/was due Nov 5/);
  });

  it("explains what it needs when nothing is found", async () => {
    render(<RecurringContent />);
    expect((await screen.findByTestId("recurring-empty")).textContent).toMatch(/at least three payments/);
  });

  it("shows an error when the request fails", async () => {
    ok = false;
    render(<RecurringContent />);
    expect(await screen.findByText(/could not load recurring/i)).toBeTruthy();
  });
});
