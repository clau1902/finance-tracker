import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent, within } from "@testing-library/react";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/hooks/use-auto-refresh", () => ({ useAutoRefresh: () => {} }));
const nav = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(nav.query) }));

import { TransactionsContent } from "@/components/transactions-content";
import { formatCurrency } from "@/lib/format";

const day = (daysAgo: number) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString();
};
const food = { name: "Groceries", color: "#c49540", icon: "tag" };
const tx = (id: number, over: Record<string, unknown> = {}) => ({
  id, description: `SHOP ${id}`, amount: "10.00", type: "expense", date: day(0), notes: null,
  categoryId: 1, accountId: 1, externalId: null, category: food, account: { name: "Main", currency: "EUR" }, ...over,
});
const categories = [
  { id: 1, name: "Groceries", type: "expense", color: "#c49540" },
  { id: 2, name: "Dining Out", type: "expense", color: "#aa5500" },
  { id: 3, name: "Salary", type: "income", color: "#00aa55" },
];
const accounts = [
  { id: 1, name: "Main", type: "checking", externalAccountId: "tl-1" },
  { id: 2, name: "Dollars", type: "checking", externalAccountId: null },
];

let list: unknown[] = [];
let patchOk = true;
let deleteOk = true;
const urls = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([u]) => String(u));
const txCalls = () => urls().filter((u) => u.startsWith("/api/transactions?"));
const lastQuery = () => new URLSearchParams(txCalls().at(-1)!.split("?")[1]);
const fetched = (method: string) =>
  (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find(([, i]) => (i as RequestInit | undefined)?.method === method) as [string, RequestInit] | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  nav.query = "";
  list = [];
  patchOk = true;
  deleteOk = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/categories") return { ok: true, json: async () => categories };
    if (url === "/api/accounts") return { ok: true, json: async () => accounts };
    if (url === "/api/user/currency") return { ok: true, json: async () => ({ currency: "EUR" }) };
    if (init?.method === "PATCH") return { ok: patchOk, json: async () => ({ similarUpdated: 2 }) };
    if (init?.method === "DELETE") return { ok: deleteOk, json: async () => ({}) };
    if (url.startsWith("/api/transactions?")) return { ok: true, json: async () => list };
    throw new Error(`unexpected ${url}`);
  }));
});
afterEach(cleanup);

const eur = (n: number) => formatCurrency(n, "EUR");
// The amount's text has a non-breaking space, which getByText's own text clean-up would not match.
const span = (text: string) => (_: string, el: Element | null) => el?.tagName === "SPAN" && el.textContent === text;

describe("Transactions page: what is shown", () => {
  it("says there are none yet, and offers to add one", async () => {
    render(<TransactionsContent />);
    expect(await screen.findByText("No transactions yet")).toBeTruthy();
    expect(screen.getByText("0 transactions")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add transaction" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Export/ })).toBeNull();
  });

  it("totals income, expenses and net, leaving transfers out", async () => {
    list = [
      tx(1, { amount: "30.00" }),
      tx(2, { amount: "20.00" }),
      tx(3, { amount: "100.00", type: "income", categoryId: 3, category: { name: "Salary", color: "#00aa55", icon: "tag" } }),
      tx(4, { amount: "500.00", type: "transfer" }),
    ];
    render(<TransactionsContent />);
    expect(await screen.findByText("4 transactions")).toBeTruthy();
    expect(screen.getByText("Total Income").nextElementSibling!.textContent).toBe(`+${eur(100)}`);
    expect(screen.getByText("Total Expenses").nextElementSibling!.textContent).toBe(`-${eur(50)}`);
    expect(screen.getByText("Net").nextElementSibling!.textContent).toBe(`+${eur(50)}`);
  });

  it("shows one row per currency when accounts use different ones", async () => {
    list = [tx(1, { amount: "30.00" }), tx(2, { amount: "40.00", account: { name: "Dollars", currency: "USD" }, accountId: 2 })];
    render(<TransactionsContent />);
    await screen.findByText("2 transactions");
    expect(screen.queryByText("Total Income")).toBeNull();
    expect(screen.getAllByText(span(`-${formatCurrency(30, "EUR")}`)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(span(`-${formatCurrency(40, "USD")}`)).length).toBeGreaterThan(0);
  });

  it("breaks the totals down by account when several accounts have transactions", async () => {
    list = [tx(1, { amount: "30.00" }), tx(2, { amount: "40.00", accountId: 2, account: { name: "Dollars", currency: "USD" } })];
    render(<TransactionsContent />);
    expect(await screen.findByText("Breakdown by account")).toBeTruthy();
    expect(screen.getByText("TrueLayer")).toBeTruthy(); // only the bank-linked account
  });

  it("groups by day with Today and Yesterday labels, newest first as given", async () => {
    list = [tx(1, { date: day(0) }), tx(2, { date: day(0) }), tx(3, { date: day(1) }), tx(4, { date: day(5) })];
    render(<TransactionsContent />);
    await screen.findByText("4 transactions");
    expect(screen.getAllByText("Today")).toHaveLength(1);
    expect(screen.getAllByText("Yesterday")).toHaveLength(1);
    expect(screen.getByText("SHOP 3").compareDocumentPosition(screen.getByText("SHOP 4"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("shows the sign, the account's currency, the category and the note", async () => {
    list = [tx(1, { amount: "12.50", notes: "for the party" }), tx(2, { type: "income", amount: "5.00", categoryId: 3, category: { name: "Salary", color: "#00aa55", icon: "tag" } }), tx(3, { type: "transfer", amount: "7.00", categoryId: null, category: null })];
    render(<TransactionsContent />);
    await screen.findByText("3 transactions");
    expect(screen.getByText("for the party")).toBeTruthy();
    expect(screen.getAllByText(span(`-${eur(12.5)}`)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(span(`+${eur(5)}`)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(span(`⇄ ${eur(7)}`))).toHaveLength(1);
    expect(screen.getByText("+ category")).toBeTruthy();
  });

  it("starts on the account named in the address", async () => {
    nav.query = "accountId=2";
    render(<TransactionsContent />);
    await screen.findByText("No transactions match your filters");
    expect(lastQuery().get("accountId")).toBe("2");
  });
});

describe("Transactions page: searching and filtering", () => {
  it("asks the server for 50 at a time and offers more only when a full page came back", async () => {
    list = Array.from({ length: 50 }, (_, i) => tx(i + 1));
    render(<TransactionsContent />);
    await screen.findByText("50 transactions");
    expect(lastQuery().get("limit")).toBe("50");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(txCalls().length).toBe(2));
    expect(lastQuery().get("offset")).toBe("50");
    list = [tx(99)];
    cleanup();
    render(<TransactionsContent />);
    await screen.findByText("1 transaction");
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("waits for the typing to stop before searching", async () => {
    render(<TransactionsContent />);
    await screen.findByText("No transactions yet");
    const before = txCalls().length;
    fireEvent.change(screen.getByPlaceholderText("Search transactions..."), { target: { value: "cafe" } });
    expect(txCalls().length).toBe(before);
    await waitFor(() => expect(lastQuery().get("search")).toBe("cafe"));
  });

  it("sends the dates, and the quick ranges set them", async () => {
    render(<TransactionsContent />);
    await screen.findByText("No transactions yet");
    fireEvent.click(screen.getByRole("button", { name: "This year" }));
    await waitFor(() => expect(lastQuery().get("from")).toBe(`${new Date().getFullYear()}-01-01`));
    expect(lastQuery().get("to")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Last month" }));
    await waitFor(() => expect(lastQuery().get("to")).toMatch(/^\d{4}-\d{2}-(28|29|30|31)$/));
    expect((screen.getByTitle("From date") as HTMLInputElement).value).toMatch(/-01$/);
  });

  it("says nothing matches when filters hide everything, and clears them", async () => {
    render(<TransactionsContent />);
    await screen.findByText("No transactions yet");
    fireEvent.change(screen.getByTitle("From date"), { target: { value: "2026-01-01" } });
    expect(await screen.findByText("No transactions match your filters")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /Clear/ })[0]);
    await waitFor(() => expect(lastQuery().get("from")).toBeNull());
    expect(await screen.findByText("No transactions yet")).toBeTruthy();
  });
});

describe("Transactions page: changes", () => {
  it("changes a category, and says how many similar ones moved too", async () => {
    list = [tx(1)];
    render(<TransactionsContent />);
    fireEvent.pointerDown(await screen.findByText("Groceries"), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Dining Out/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [url, init] = fetched("PATCH")!;
    expect(url).toBe("/api/transactions/1");
    expect(JSON.parse(String(init.body))).toEqual({ categoryId: 2 });
    expect(toast.success.mock.calls[0][0]).toBe("Category updated, and 2 similar transactions moved too. Future imports will use it.");
    expect(screen.queryByRole("menuitem", { name: /Salary/ })).toBeNull(); // only categories of the same type
  });

  it("reports a failed category change", async () => {
    patchOk = false;
    list = [tx(1)];
    render(<TransactionsContent />);
    fireEvent.pointerDown(await screen.findByText("Groceries"), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove category" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to update category"));
    expect(JSON.parse(String(fetched("PATCH")![1].body))).toEqual({ categoryId: null });
  });

  it("deletes only after confirming", async () => {
    list = [tx(1)];
    render(<TransactionsContent />);
    await screen.findByText("SHOP 1");
    const row = screen.getByText("SHOP 1").closest("div.group") as HTMLElement;
    fireEvent.click(within(row).getAllByRole("button").at(-1)!);
    expect(await screen.findByText("Delete transaction?")).toBeTruthy();
    expect(fetched("DELETE")).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Transaction deleted"));
    expect(fetched("DELETE")![0]).toBe("/api/transactions/1");
  });

  it("reports a failed delete", async () => {
    deleteOk = false;
    list = [tx(1)];
    render(<TransactionsContent />);
    await screen.findByText("SHOP 1");
    const row = screen.getByText("SHOP 1").closest("div.group") as HTMLElement;
    fireEvent.click(within(row).getAllByRole("button").at(-1)!);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to delete transaction"));
  });

  it("exports what is shown as a CSV with quoted descriptions", async () => {
    list = [tx(1, { description: 'SHOP "ONE", LTD', amount: "12.50" })];
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => (blobs.push(b), "blob:x"));
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(<TransactionsContent />);
    fireEvent.click(await screen.findByRole("button", { name: /Export/ }));
    expect(click).toHaveBeenCalled();
    const csv = await blobs[0].text();
    expect(csv.split("\n")[0]).toBe("Date,Description,Type,Amount,Category,Account");
    expect(csv.split("\n")[1]).toContain('"SHOP ""ONE"", LTD",expense,12.50,"Groceries","Main"');
    click.mockRestore();
  });
});
