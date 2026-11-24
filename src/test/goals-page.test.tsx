import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent, within } from "@testing-library/react";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { GoalsContent } from "@/components/goals-content";
import { formatCurrency } from "@/lib/format";

const eur = (n: number) => formatCurrency(n, "EUR");

const goal = (over: Record<string, unknown> = {}) => ({
  id: 5, name: "Holiday", accountId: 3, accountName: "Savings", currency: "EUR",
  targetAmount: 3000, deadline: "2026-12-31", balance: 1600, saved: 600, remaining: 2400,
  percent: 20, status: "on_track", monthlyNeeded: 400, daysLeft: 200, ...over,
});
const accounts = [
  { id: 3, name: "Savings", type: "savings", balance: "1600.00", currency: "EUR" },
  { id: 4, name: "Card", type: "credit", balance: "-50.00", currency: "EUR" },
];
let goals: unknown[] = [];
let postOk = true;
const calls = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls as [string, RequestInit | undefined][];
const bodyOf = (method: string) => {
  const c = calls().find(([, i]) => i?.method === method);
  return c ? JSON.parse(String(c[1]!.body)) : null;
};

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
  vi.clearAllMocks();
  goals = [goal()];
  postOk = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/accounts") return { ok: true, json: async () => accounts };
    if (url === "/api/goals" && init?.method === "POST")
      return { ok: postOk, json: async () => (postOk ? goal({ id: 6 }) : { error: "nope" }) };
    if (url === "/api/goals") return { ok: true, json: async () => ({ goals }) };
    if (url.startsWith("/api/goals/")) return { ok: true, json: async () => ({}) };
    throw new Error(`unexpected ${url}`);
  }));
});
afterEach(cleanup);

describe("Goals page", () => {
  it("shows progress in the account's currency", async () => {
    render(<GoalsContent />);
    const card = await screen.findByTestId("goal-card");
    expect(within(card).getByText("Holiday")).toBeTruthy();
    expect(card.textContent).toContain(eur(600));
    expect(card.textContent).toContain(eur(3000));
    expect(card.textContent).toContain("20%");
    expect(card.textContent).toContain(`${eur(2400)} to go`);
    expect(screen.getByTestId("goal-status").textContent).toContain("On track");
    expect(screen.getByTestId("goal-status").textContent).toContain(`${eur(400)} a month`);
  });

  it("shows each state", async () => {
    goals = [
      goal({ id: 1, status: "done", percent: 100, saved: 3000, remaining: 0, monthlyNeeded: null }),
      goal({ id: 2, status: "behind", monthlyNeeded: 650 }),
      goal({ id: 3, status: "overdue", monthlyNeeded: null }),
      goal({ id: 4, status: "no_deadline", deadline: null, monthlyNeeded: null }),
    ];
    render(<GoalsContent />);
    await screen.findAllByTestId("goal-card");
    const text = screen.getAllByTestId("goal-status").map((n) => n.textContent);
    expect(text).toHaveLength(3); // no status line without a deadline
    expect(text[0]).toContain("Goal reached");
    expect(text[1]).toContain("Behind");
    expect(text[2]).toContain("deadline has passed");
  });

  it("explains the empty state, and asks for an account first when there is none", async () => {
    goals = [];
    render(<GoalsContent />);
    expect(await screen.findByText("No savings goals yet")).toBeTruthy();
    expect((screen.getByRole("button", { name: /New goal/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("only offers accounts that can hold savings", async () => {
    goals = [];
    render(<GoalsContent />);
    await screen.findByText("No savings goals yet");
    fireEvent.click(screen.getByRole("button", { name: /New goal/ }));
    fireEvent.keyDown(await screen.findByLabelText("Account that holds it"), { key: "Enter" });
    expect(await screen.findByRole("option", { name: /Savings/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Card/ })).toBeNull();
  });

  it("creates a goal with the chosen account, target and deadline", async () => {
    render(<GoalsContent />);
    await screen.findByTestId("goal-card");
    fireEvent.click(screen.getByRole("button", { name: /New goal/ }));
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Trip" } });
    fireEvent.keyDown(screen.getByLabelText("Account that holds it"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: /Savings/ }));
    fireEvent.change(screen.getByLabelText(/Target/), { target: { value: "2500" } });
    fireEvent.change(screen.getByLabelText(/Reach it by/), { target: { value: "2099-01-31" } });
    fireEvent.click(screen.getByRole("button", { name: "Create goal" }));
    await waitFor(() => expect(bodyOf("POST")).not.toBeNull());
    expect(bodyOf("POST")).toEqual({ name: "Trip", accountId: 3, targetAmount: 2500, deadline: "2099-01-31", countExisting: false });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Goal created"));
  });

  it("lets the user count the money already in the account", async () => {
    render(<GoalsContent />);
    await screen.findByTestId("goal-card");
    fireEvent.click(screen.getByRole("button", { name: /New goal/ }));
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Trip" } });
    fireEvent.keyDown(screen.getByLabelText("Account that holds it"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: /Savings/ }));
    fireEvent.change(screen.getByLabelText(/Target/), { target: { value: "2500" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Create goal" }));
    await waitFor(() => expect(bodyOf("POST")).not.toBeNull());
    expect(bodyOf("POST").countExisting).toBe(true);
    expect(bodyOf("POST").deadline).toBeNull();
  });

  it("shows the server's error when creating fails", async () => {
    postOk = false;
    render(<GoalsContent />);
    await screen.findByTestId("goal-card");
    fireEvent.click(screen.getByRole("button", { name: /New goal/ }));
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Trip" } });
    fireEvent.keyDown(screen.getByLabelText("Account that holds it"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: /Savings/ }));
    fireEvent.change(screen.getByLabelText(/Target/), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Create goal" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("nope"));
  });

  it("edits only what changed", async () => {
    render(<GoalsContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Holiday" }));
    fireEvent.change(await screen.findByLabelText(/Target/), { target: { value: "3500" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodyOf("PATCH")).not.toBeNull());
    expect(bodyOf("PATCH")).toEqual({ targetAmount: 3500 });
  });

  it("can clear the deadline", async () => {
    render(<GoalsContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Holiday" }));
    fireEvent.change(await screen.findByLabelText(/Reach it by/, { selector: "#edit-goal-deadline" }), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodyOf("PATCH")).toEqual({ deadline: null }));
  });

  it("does not call the server when nothing changed", async () => {
    render(<GoalsContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Holiday" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save changes" }));
    expect(bodyOf("PATCH")).toBeNull();
  });

  it("deletes after confirming", async () => {
    render(<GoalsContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete Holiday" }));
    expect(await screen.findByText(/Your account and its money are not affected/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls().some(([u, i]) => u === "/api/goals/5" && i?.method === "DELETE")).toBe(true));
  });
});
