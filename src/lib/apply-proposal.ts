/**
 * Describes and applies the assistant's proposals. Applying only happens when the
 * user presses Confirm, and goes through the app's normal routes, which check
 * ownership, amounts and the rest, exactly as if the user had done it by hand.
 */
import { formatCurrency } from "@/lib/format";
import type { Proposal } from "@/lib/chat-proposals";

export interface Outcome {
  ok: boolean;
  message: string;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** One line saying exactly what confirming would do. */
export function describeProposal(p: Proposal): string {
  if (p.kind === "categorize") {
    const n = p.transactionCount;
    return `File ${n} ${n === 1 ? "expense" : "expenses"} from ${p.merchant} under ${p.categoryName}, and file future ones there too.`;
  }
  if (p.kind === "budget") {
    return `Set a ${p.categoryName} budget of ${formatCurrency(p.amount, p.currency)} for ${MONTHS[p.month - 1]} ${p.year}.`;
  }
  const by = p.deadline ? ` by ${p.deadline}` : "";
  const pace = p.monthlyNeeded !== null ? ` That is about ${formatCurrency(p.monthlyNeeded, p.currency)} a month.` : "";
  return `Create the goal "${p.name}": ${formatCurrency(p.targetAmount, p.currency)}${by}, following ${p.accountName}.${pace}`;
}

/** Where to look at the result. */
export function proposalPage(p: Proposal): { href: string; label: string } {
  if (p.kind === "categorize") return { href: "/transactions", label: "Transactions" };
  if (p.kind === "budget") return { href: "/budgets", label: "Budgets" };
  return { href: "/goals", label: "Goals" };
}

async function send(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: {} };
  }
}

export async function applyProposal(p: Proposal): Promise<Outcome> {
  if (p.kind === "categorize") {
    const r = await send("/api/transactions/categorize", { merchant: p.label, categoryId: p.categoryId });
    if (!r.ok) return { ok: false, message: failure(r, "Could not file these expenses.") };
    const n = Number(r.data.updated ?? 0);
    return { ok: true, message: `Filed ${n} ${n === 1 ? "expense" : "expenses"} under ${p.categoryName}.` };
  }
  if (p.kind === "budget") {
    const r = await send("/api/budgets", { categoryId: p.categoryId, amount: p.amount, month: p.month, year: p.year });
    if (!r.ok) return { ok: false, message: failure(r, "Could not set the budget.") };
    return { ok: true, message: `Budget set for ${p.categoryName}.` };
  }
  const r = await send("/api/goals", {
    name: p.name,
    accountId: p.accountId,
    targetAmount: p.targetAmount,
    deadline: p.deadline,
    countExisting: false,
  });
  if (!r.ok) return { ok: false, message: failure(r, "Could not create the goal.") };
  return { ok: true, message: `Goal "${p.name}" created.` };
}

function failure(r: { status: number; data: Record<string, unknown> }, fallback: string): string {
  if (r.status === 429) return "Too many requests. Please wait a moment and try again.";
  return typeof r.data.error === "string" && r.data.error !== "Invalid input" ? r.data.error : fallback;
}
