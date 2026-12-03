import { describe, it, expect, vi, beforeEach } from "vitest";
import { formatCurrency } from "@/lib/format";
import { applyProposal, describeProposal, proposalPage } from "@/lib/apply-proposal";
import type { Proposal } from "@/lib/chat-proposals";

const categorize: Proposal = { kind: "categorize", label: "MERCADONA VALENCIA 0123", merchant: "Mercadona Valencia", categoryId: 5, categoryName: "Groceries", transactionCount: 2 };
const budget: Proposal = { kind: "budget", categoryId: 5, categoryName: "Groceries", amount: 250, month: 11, year: 2026, currency: "EUR" };
const goal: Proposal = { kind: "goal", name: "Holiday", accountId: 10, accountName: "Main", currency: "EUR", targetAmount: 1000, deadline: "2027-05-12", monthlyNeeded: 160 };

let reply: { ok: boolean; status: number; body: unknown };
const sent = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls as [string, RequestInit][];

beforeEach(() => {
  reply = { ok: true, status: 200, body: {} };
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: reply.ok, status: reply.status, json: async () => reply.body })));
});

describe("describeProposal", () => {
  it("says exactly what confirming would do", () => {
    expect(describeProposal(categorize)).toBe("File 2 expenses from Mercadona Valencia under Groceries, and file future ones there too.");
    expect(describeProposal({ ...categorize, transactionCount: 1 })).toContain("File 1 expense from");
    expect(describeProposal(budget)).toBe(`Set a Groceries budget of ${formatCurrency(250, "EUR")} for November 2026.`);
    expect(describeProposal(goal)).toBe(
      `Create the goal "Holiday": ${formatCurrency(1000, "EUR")} by 2027-05-12, following Main. That is about ${formatCurrency(160, "EUR")} a month.`
    );
    expect(describeProposal({ ...goal, deadline: null, monthlyNeeded: null })).not.toMatch(/a month| by /);
  });

  it("points at the page where the result can be seen", () => {
    expect(proposalPage(categorize).href).toBe("/transactions");
    expect(proposalPage(budget).href).toBe("/budgets");
    expect(proposalPage(goal).href).toBe("/goals");
  });
});

describe("applyProposal", () => {
  it("files a merchant through the categorize route", async () => {
    reply.body = { updated: 2 };
    expect(await applyProposal(categorize)).toEqual({ ok: true, message: "Filed 2 expenses under Groceries." });
    expect(sent()[0][0]).toBe("/api/transactions/categorize");
    expect(JSON.parse(String(sent()[0][1].body))).toEqual({ merchant: "MERCADONA VALENCIA 0123", categoryId: 5 });
  });

  it("sets a budget through the budgets route", async () => {
    expect((await applyProposal(budget)).ok).toBe(true);
    expect(sent()[0][0]).toBe("/api/budgets");
    expect(JSON.parse(String(sent()[0][1].body))).toEqual({ categoryId: 5, amount: 250, month: 11, year: 2026 });
  });

  it("creates a goal that counts only new savings", async () => {
    expect((await applyProposal(goal)).ok).toBe(true);
    expect(sent()[0][0]).toBe("/api/goals");
    expect(JSON.parse(String(sent()[0][1].body))).toEqual({ name: "Holiday", accountId: 10, targetAmount: 1000, deadline: "2027-05-12", countExisting: false });
  });

  it("reports the app's own message when it says no, e.g. a budget that already exists", async () => {
    reply = { ok: false, status: 409, body: { error: "A budget for this category already exists" } };
    expect(await applyProposal(budget)).toEqual({ ok: false, message: "A budget for this category already exists" });
  });

  it("uses a plain message for rate limits, generic validation errors and a dead network", async () => {
    reply = { ok: false, status: 429, body: {} };
    expect((await applyProposal(goal)).message).toMatch(/Too many requests/);
    reply = { ok: false, status: 400, body: { error: "Invalid input" } };
    expect((await applyProposal(goal)).message).toBe("Could not create the goal.");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await applyProposal(categorize)).toEqual({ ok: false, message: "Could not file these expenses." });
  });
});
