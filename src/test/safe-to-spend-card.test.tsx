import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import { SafeToSpendCard } from "@/components/safe-to-spend-card";
import { TRANSACTIONS_CHANGED_EVENT } from "@/components/budget-alerts";

const base = {
  hasBudgets: true,
  budgeted: 600,
  spent: 140,
  leftToSpend: 460,
  overBy: 0,
  daysLeft: 8,
  perDay: 57.5,
  next7Days: 402.5,
  unbudgetedSpent: 0,
};
let payload: Record<string, unknown> = base;
let ok = true;
const fetchMock = () => fetch as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  payload = base;
  ok = true;
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok, json: async () => payload })));
});
afterEach(() => cleanup());

describe("SafeToSpendCard", () => {
  it("shows the daily allowance and what is left", async () => {
    render(<SafeToSpendCard currency="EUR" />);
    const headline = await screen.findByTestId("safe-headline");
    expect(headline.textContent).toContain("57,50");
    expect(screen.getByTestId("safe-detail").textContent).toMatch(/460,00.*8 days.*402,50.*7 days/);
  });

  it("says so plainly when nothing is left", async () => {
    payload = { ...base, leftToSpend: 0, perDay: 0, next7Days: 0, overBy: 25 };
    render(<SafeToSpendCard />);
    expect((await screen.findByTestId("safe-headline")).textContent).toMatch(/Nothing left/);
    expect(screen.getByTestId("safe-over").textContent).toMatch(/25\.00 over/);
  });

  it("on the last day uses the singular and skips the weekly figure", async () => {
    payload = { ...base, daysLeft: 1, perDay: 90, next7Days: 90, leftToSpend: 90 };
    render(<SafeToSpendCard />);
    const detail = (await screen.findByTestId("safe-detail")).textContent!;
    expect(detail).toMatch(/next 1 day$/);
  });

  it("mentions spending that no budget covers", async () => {
    payload = { ...base, unbudgetedSpent: 42 };
    render(<SafeToSpendCard />);
    expect((await screen.findByTestId("safe-unbudgeted")).textContent).toMatch(/42\.00 spent.*no budget/);
  });

  it("says how much is already set aside for bills", async () => {
    payload = { ...base, reservedForBills: 900 };
    render(<SafeToSpendCard />);
    expect((await screen.findByTestId("safe-reserved")).textContent).toMatch(/900\.00 already set aside for bills/);
    expect(screen.getByTestId("safe-detail").textContent).toMatch(/after bills/);
  });

  it("invites the user to create budgets when there are none", async () => {
    payload = { ...base, hasBudgets: false };
    render(<SafeToSpendCard />);
    expect(await screen.findByRole("link", { name: /create budgets/i })).toHaveAttribute("href", "/budgets");
  });

  it("renders nothing if the request fails", async () => {
    ok = false;
    const { container } = render(<SafeToSpendCard />);
    await waitFor(() => expect(fetchMock()).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("refreshes when transactions change", async () => {
    render(<SafeToSpendCard />);
    await screen.findByTestId("safe-headline");
    payload = { ...base, perDay: 10, leftToSpend: 80, next7Days: 70 };
    fireEvent(window, new Event(TRANSACTIONS_CHANGED_EVENT));
    await waitFor(() => expect(screen.getByTestId("safe-headline").textContent).toContain("10.00"));
  });
});
