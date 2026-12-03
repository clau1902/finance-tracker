import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, act } from "@testing-library/react";

const chat = vi.hoisted(() => ({ sendMessage: vi.fn(), status: "ready" }));
vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({ messages: [], sendMessage: chat.sendMessage, status: chat.status, error: undefined }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/hooks/use-auto-refresh", () => ({ useAutoRefresh: () => {} }));

import { AiChat } from "@/components/ai-chat";
import { BudgetsContent } from "@/components/budgets-content";
import { GoalsContent } from "@/components/goals-content";

let setting = { available: true, enabled: true };
const now = new Date();
const month = now.getMonth() + 1;
const year = now.getFullYear();
let budgets: unknown[] = [];
let goals: unknown[] = [];

const budget = (id: number, name: string, spent: number) => ({ id, amount: "100.00", spent, month, year, category: { id, name, color: "#c49540", icon: "tag" } });
const goal = (over: object) => ({
  id: 5, name: "Holiday", accountId: 3, accountName: "Savings", currency: "EUR", targetAmount: 3000, deadline: "2027-12-31",
  balance: 1600, saved: 600, remaining: 2400, percent: 20, status: "on_track", monthlyNeeded: 400, daysLeft: 200, ...over,
});

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  chat.sendMessage.mockClear();
  chat.status = "ready";
  setting = { available: true, enabled: true };
  budgets = [];
  goals = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/user/ai") {
      if (init?.method === "PATCH") setting = { ...setting, enabled: JSON.parse(String(init.body)).enabled };
      return { ok: true, json: async () => setting };
    }
    if (url === "/api/user/currency") return { ok: true, json: async () => ({ currency: "USD" }) };
    if (url === "/api/categories") return { ok: true, json: async () => [] };
    if (url.startsWith("/api/budgets")) return { ok: true, json: async () => budgets };
    if (url === "/api/accounts") return { ok: true, json: async () => [] };
    if (url === "/api/goals") return { ok: true, json: async () => ({ goals }) };
    throw new Error(`unexpected ${url}`);
  }));
});
afterEach(cleanup);

const ask = (question: string) => act(() => void window.dispatchEvent(new CustomEvent("ai-assistant-ask", { detail: { question } })));

describe("the chat panel answers a page's question", () => {
  it("opens and sends it straight away when the user has agreed", async () => {
    render(<AiChat />);
    await screen.findByLabelText("Open AI assistant");
    ask("Why am I over?");
    expect(chat.sendMessage).toHaveBeenCalledWith({ text: "Why am I over?" });
    expect(await screen.findByPlaceholderText("Ask about your finances…")).toBeTruthy();
  });

  it("only opens the panel, with the question in the box, until the user has agreed", async () => {
    setting = { available: true, enabled: false };
    render(<AiChat />);
    await screen.findByLabelText("Open AI assistant");
    ask("Why am I over?");
    expect(await screen.findByTestId("ai-consent")).toBeTruthy();
    expect(chat.sendMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Turn on the assistant" }));
    expect(((await screen.findByPlaceholderText("Ask about your finances…")) as HTMLInputElement).value).toBe("Why am I over?");
    expect(chat.sendMessage).not.toHaveBeenCalled();
  });

  it("does not interrupt an answer that is still coming", async () => {
    chat.status = "streaming";
    render(<AiChat />);
    await screen.findByLabelText("Open AI assistant");
    ask("Why am I over?");
    expect(chat.sendMessage).not.toHaveBeenCalled();
    expect(((await screen.findByPlaceholderText("Ask about your finances…")) as HTMLInputElement).value).toBe("Why am I over?");
  });

  it("ignores events that carry no question", async () => {
    render(<AiChat />);
    await screen.findByLabelText("Open AI assistant");
    act(() => void window.dispatchEvent(new CustomEvent("ai-assistant-ask", { detail: {} })));
    act(() => void window.dispatchEvent(new CustomEvent("ai-assistant-ask", { detail: { question: "  " } })));
    expect(chat.sendMessage).not.toHaveBeenCalled();
  });
});

describe("budgets page", () => {
  it("offers 'Why am I over?' only on a budget that is over, and asks about that category", async () => {
    budgets = [budget(1, "Dining Out", 150), budget(2, "Groceries", 10)];
    const heard = vi.fn();
    window.addEventListener("ai-assistant-ask", (e) => heard((e as CustomEvent).detail.question));
    render(<BudgetsContent />);
    const button = await screen.findByRole("button", { name: "Why am I over?" });
    expect(screen.getAllByRole("button", { name: "Why am I over?" })).toHaveLength(1);
    fireEvent.click(button);
    expect(heard).toHaveBeenCalledOnce();
    expect(heard.mock.calls[0][0]).toMatch(/over my Dining Out budget in \w+ \d{4}/);
  });

  it("shows no button when the assistant does not exist on this installation", async () => {
    setting = { available: false, enabled: false };
    budgets = [budget(1, "Dining Out", 150)];
    render(<BudgetsContent />);
    await screen.findByText("Dining Out");
    await waitFor(() => expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.some(([u]) => u === "/api/user/ai")).toBe(true));
    expect(screen.queryByRole("button", { name: "Why am I over?" })).toBeNull();
  });
});

describe("goals page", () => {
  it("offers help on a goal that is behind or late, not on one on track", async () => {
    goals = [goal({ id: 1, name: "Holiday", status: "behind" }), goal({ id: 2, name: "Car", status: "on_track" }), goal({ id: 3, name: "Roof", status: "overdue" })];
    render(<GoalsContent />);
    await waitFor(() => expect(screen.getAllByRole("button", { name: "How do I get back on track?" })).toHaveLength(2));
  });
});
