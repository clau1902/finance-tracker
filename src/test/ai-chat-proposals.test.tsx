import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";

const chat = vi.hoisted(() => ({ messages: [] as unknown[] }));
vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({ messages: chat.messages, sendMessage: vi.fn(), status: "ready", error: undefined }),
}));

import { AiChat } from "@/components/ai-chat";

const proposals = [
  { kind: "categorize", label: "MERCADONA VALENCIA 01", merchant: "Mercadona Valencia", categoryId: 5, categoryName: "Groceries", transactionCount: 2 },
  { kind: "budget", categoryId: 5, categoryName: "Groceries", amount: 250, month: 11, year: 2026, currency: "EUR" },
];

let failBudget = false;
const posts = () =>
  (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(([, i]) => (i as RequestInit | undefined)?.method === "POST") as [string, RequestInit][];

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  failBudget = false;
  chat.messages = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Sort my groceries" }] },
    {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "text", text: "I suggest these." },
        { type: "tool-proposeChanges", toolCallId: "call-1", state: "output-available", output: { proposals, problems: [], note: "" } },
      ],
    },
  ];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/user/ai") return { ok: true, json: async () => ({ available: true, enabled: true }) };
    if (url === "/api/budgets" && failBudget) return { ok: false, status: 409, json: async () => ({ error: "A budget for this category already exists" }) };
    if (init?.method === "POST") return { ok: true, status: 200, json: async () => ({ updated: 2 }) };
    throw new Error(`unexpected ${url}`);
  }));
});
afterEach(cleanup);

const open = async () => {
  render(<AiChat />);
  fireEvent.click(await screen.findByLabelText("Open AI assistant"));
};

describe("AI assistant: suggested changes", () => {
  it("shows what would change and changes nothing until Confirm is pressed", async () => {
    await open();
    const card = screen.getByTestId("ai-proposal");
    expect(card.textContent).toContain("Nothing changes until you confirm");
    expect(card.textContent).toContain("File 2 expenses from Mercadona Valencia under Groceries");
    expect(card.textContent).toContain("Set a Groceries budget");
    expect(posts()).toEqual([]);
  });

  it("applies every suggestion through the normal routes on Confirm, then cannot be confirmed again", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.getByTestId("ai-proposal").textContent).toContain("Budget set for Groceries."));

    expect(posts().map(([url]) => url)).toEqual(["/api/transactions/categorize", "/api/budgets"]);
    expect(screen.getByTestId("ai-proposal").textContent).toContain("Filed 2 expenses under Groceries.");
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
    expect(screen.getByRole("link", { name: "View Budgets" }).getAttribute("href")).toBe("/budgets");
  });

  it("reports the one that failed without hiding the one that worked", async () => {
    failBudget = true;
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect((await screen.findByRole("alert")).textContent).toBe("A budget for this category already exists");
    expect(screen.getByTestId("ai-proposal").textContent).toContain("Filed 2 expenses under Groceries.");
  });

  it("changes nothing when the user says not now", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.getByTestId("ai-proposal").textContent).toContain("Dismissed. Nothing was changed.");
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(posts()).toEqual([]);
  });

  it("shows no card when the assistant found nothing it could propose", async () => {
    chat.messages = [
      { id: "a1", role: "assistant", parts: [{ type: "tool-proposeChanges", toolCallId: "c", state: "output-available", output: { proposals: [], problems: ["x"] } }, { type: "text", text: "I could not." }] },
    ];
    await open();
    expect(screen.queryByTestId("ai-proposal")).toBeNull();
  });
});
