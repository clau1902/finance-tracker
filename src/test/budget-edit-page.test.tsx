import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/hooks/use-auto-refresh", () => ({ useAutoRefresh: () => {} }));

import { BudgetsContent } from "@/components/budgets-content";

const now = new Date();
const budget = (id: number, catId: number, name: string, amount: string) => ({
  id, amount, spent: 10, month: now.getMonth() + 1, year: now.getFullYear(),
  category: { id: catId, name, color: "#000000", icon: "tag" },
});
let budgets = [budget(5, 2, "Groceries", "400.00")];
let patchOk = true;
let mainCurrency = "USD";
const calls = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls;

beforeEach(() => {
  // jsdom lacks these, and Radix Select calls them when it opens.
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
  vi.clearAllMocks();
  budgets = [budget(5, 2, "Groceries", "400.00")];
  patchOk = true;
  mainCurrency = "USD";
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/user/currency") return { ok: true, json: async () => ({ currency: mainCurrency }) };
    if (url === "/api/categories")
      return { ok: true, json: async () => [
        { id: 2, name: "Groceries", type: "expense", color: "#000" },
        { id: 3, name: "Transport", type: "expense", color: "#000" },
        { id: 4, name: "Uncategorized", type: "expense", color: "#000" },
        { id: 9, name: "Salary", type: "income", color: "#000" },
      ] };
    if (init?.method === "PATCH") return { ok: patchOk, json: async () => (patchOk ? {} : { error: "nope" }) };
    if (url.startsWith("/api/budgets")) return { ok: true, json: async () => budgets };
    throw new Error(`unexpected ${url}`);
  }));
});
afterEach(() => cleanup());

describe("Budgets page: edit a limit", () => {
  it("opens a dialog with the current amount and saves only the new amount", async () => {
    render(<BudgetsContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Groceries limit" }));

    const input = (await screen.findByLabelText(/Monthly Limit/)) as HTMLInputElement;
    expect(input.value).toBe("400");
    fireEvent.change(input, { target: { value: "450.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Groceries limit updated"));
    const patchCall = calls().find(([, init]) => init?.method === "PATCH")!;
    expect(patchCall[0]).toBe("/api/budgets/5");
    expect(JSON.parse(patchCall[1].body)).toEqual({ amount: 450.5 });
  });

  it("shows the server's error and keeps the dialog open when saving fails", async () => {
    patchOk = false;
    render(<BudgetsContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Groceries limit" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("nope"));
    expect(screen.getByLabelText(/Monthly Limit/)).toBeTruthy();
  });

  it("asks the alert checker to re-run after a change", async () => {
    const seen = vi.fn();
    window.addEventListener("finance:transactions-changed", seen);
    render(<BudgetsContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Groceries limit" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(seen).toHaveBeenCalled());
    window.removeEventListener("finance:transactions-changed", seen);
  });
});

describe("Budgets page: Add Budget category list", () => {
  it("leaves out categories that already have a budget, Uncategorized, and income categories", async () => {
    render(<BudgetsContent />);
    fireEvent.click(await screen.findByRole("button", { name: /Add Budget/ }));
    fireEvent.click(await screen.findByRole("combobox"));

    const options = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(options).toEqual(["Transport"]);
  });
});

describe("Budgets page: main currency", () => {
  it("shows amounts and the limit label in the user's currency, not dollars", async () => {
    mainCurrency = "EUR";
    render(<BudgetsContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Groceries limit" }));

    expect(await screen.findByText("Monthly Limit (€)")).toBeTruthy();
    expect(document.body.textContent).toContain("€");
    expect(document.body.textContent).not.toContain("$");
  });

  it("still uses dollars for a dollar user", async () => {
    render(<BudgetsContent />);
    fireEvent.click(await screen.findByRole("button", { name: /Add Budget/ }));
    expect(await screen.findByText("Monthly Limit ($)")).toBeTruthy();
  });
});
