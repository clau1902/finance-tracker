import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, waitFor, cleanup, configure } from "@testing-library/react";

// The component waits 1.5 s before its first check, longer than the default 1 s waitFor.
configure({ asyncUtilTimeout: 4000 });

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { BudgetAlerts, TRANSACTIONS_CHANGED_EVENT, pruneNotified } from "@/components/budget-alerts";

type A = { budgetId: number; category: string; limit: number; spent: number; pct: number; level: string; projected: number | null };
const alert = (over: Partial<A> & Pick<A, "budgetId" | "level">): A => ({
  category: "Groceries",
  limit: 100,
  spent: 85,
  pct: 85,
  projected: null,
  ...over,
});

let alerts: A[] = [];
let alertCurrency = "USD";
const fetchMock = () => (fetch as unknown as ReturnType<typeof vi.fn>);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  alerts = [];
  alertCurrency = "USD";
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ alerts, currency: alertCurrency }) })));
});
afterEach(() => cleanup());

const toastCount = () => toast.warning.mock.calls.length + toast.error.mock.calls.length;

describe("BudgetAlerts", () => {
  it("warns when a budget reaches its warning level", async () => {
    alerts = [alert({ budgetId: 1, level: "warning" })];
    render(<BudgetAlerts />);

    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(toast.warning.mock.calls[0][0]).toContain("Groceries is at 85% of its budget");
  });

  it("shows an error toast when a budget is over", async () => {
    alerts = [alert({ budgetId: 1, level: "over", spent: 130, pct: 130 })];
    render(<BudgetAlerts />);

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error.mock.calls[0][0]).toContain("over budget by");
  });

  it("explains a projected overspend", async () => {
    alerts = [alert({ budgetId: 1, level: "projected_over", spent: 50, pct: 50, projected: 160 })];
    render(<BudgetAlerts />);

    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(toast.warning.mock.calls[0][0]).toContain("on pace to exceed");
  });

  it("does not repeat a warning it already showed (reload or next check)", async () => {
    alerts = [alert({ budgetId: 1, level: "warning" })];
    const first = render(<BudgetAlerts />);
    await waitFor(() => expect(toastCount()).toBe(1));
    first.unmount();

    render(<BudgetAlerts />); // like a page reload: same localStorage
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 50));

    expect(toastCount()).toBe(1);
  });

  it("notifies again when the same budget gets worse", async () => {
    alerts = [alert({ budgetId: 1, level: "warning" })];
    const first = render(<BudgetAlerts />);
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    first.unmount();

    alerts = [alert({ budgetId: 1, level: "over", spent: 120, pct: 120 })];
    render(<BudgetAlerts />);

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
  });

  it("does not notify again when it only improves", async () => {
    alerts = [alert({ budgetId: 1, level: "over", spent: 120, pct: 120 })];
    const first = render(<BudgetAlerts />);
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    first.unmount();

    alerts = [alert({ budgetId: 1, level: "warning" })];
    render(<BudgetAlerts />);
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 50));

    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("shows at most three toasts and summarises the rest", async () => {
    alerts = [1, 2, 3, 4, 5].map((i) => alert({ budgetId: i, level: "warning", category: `Cat ${i}` }));
    render(<BudgetAlerts />);

    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(4));
    const messages = toast.warning.mock.calls.map((c) => c[0] as string);
    expect(messages.filter((m) => m.startsWith("Cat "))).toHaveLength(3);
    expect(messages.some((m) => m.includes("2 more budgets need attention"))).toBe(true);
  });

  it("re-checks right away when spending changes", async () => {
    render(<BudgetAlerts />);
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(1));

    alerts = [alert({ budgetId: 1, level: "warning" })];
    window.dispatchEvent(new Event(TRANSACTIONS_CHANGED_EVENT));

    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(fetchMock()).toHaveBeenCalledTimes(2);
  });

  it("stays quiet when the request fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    render(<BudgetAlerts />);

    await waitFor(() => expect(fetchMock()).toHaveBeenCalled());
    expect(toastCount()).toBe(0);
  });
});

describe("pruneNotified", () => {
  it("forgets budgets that are no longer in the alerts list and keeps the rest", () => {
    expect(pruneNotified({ "1": "over", "2": "warning", "3": "over" }, [2])).toEqual({ "2": "warning" });
    expect(pruneNotified({ "1": "over" }, [])).toEqual({});
  });
});

describe("BudgetAlerts: warns again after a budget recovers", () => {
  it("re-notifies when a budget goes over, recovers, and goes over again", async () => {
    alerts = [alert({ budgetId: 1, level: "over", spent: 140, pct: 140 })];
    const { unmount } = render(<BudgetsComponentHost />);
    await waitFor(() => expect(toastCount()).toBe(1));
    unmount();

    alerts = []; // limit raised: no longer needs attention
    const second = render(<BudgetsComponentHost />);
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("budget-alerts-notified") ?? "{}")).toEqual({}));
    second.unmount();

    alerts = [alert({ budgetId: 1, level: "over", spent: 160, pct: 160 })];
    render(<BudgetsComponentHost />);
    await waitFor(() => expect(toastCount()).toBe(2));
  });
});

function BudgetsComponentHost() {
  return <BudgetAlerts />;
}

describe("BudgetAlerts: currency", () => {
  it("writes amounts in the budget currency", async () => {
    alertCurrency = "EUR";
    alerts = [alert({ budgetId: 1, level: "over", spent: 140, limit: 100, pct: 140 })];
    render(<BudgetsComponentHost />);
    await waitFor(() => expect(toastCount()).toBe(1));
    const message = String((toast.error.mock.calls[0] ?? toast.warning.mock.calls[0])[0]);
    expect(message).toContain("€");
    expect(message).not.toContain("$");
  });
});
