import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/hooks/use-auto-refresh", () => ({ useAutoRefresh: () => {} }));
vi.mock("@/components/connect-bank-button", () => ({
  ConnectBankButton: ({ children }: { children: React.ReactNode }) => <button>{children}</button>,
}));

import { AccountsContent } from "@/components/accounts-content";
import { formatCurrency } from "@/lib/format";

const account = (id: number, over: Record<string, unknown> = {}) => ({
  id, name: `Account ${id}`, type: "checking", balance: "100.00", currency: "EUR", color: "#0d9488",
  createdAt: "2026-01-01T00:00:00Z", externalAccountId: null, retired: false, ...over,
});

let list: unknown[] = [];
let reply: Record<string, { ok: boolean; body: unknown }> = {};
const calls = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls as [string, RequestInit | undefined][];
const sent = (method: string, url?: string) => calls().find(([u, i]) => i?.method === method && (!url || u === url));
const body = (c: [string, RequestInit | undefined] | undefined) => JSON.parse(String(c![1]!.body));
const eur = (n: number) => formatCurrency(n, "EUR");

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  list = [];
  reply = {};
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    if (reply[key]) return { ok: reply[key].ok, json: async () => reply[key].body };
    if (url === "/api/user/currency" && !init?.method) return { ok: true, json: async () => ({ currency: "EUR" }) };
    if (url === "/api/accounts" && !init?.method) return { ok: true, json: async () => list };
    return { ok: true, json: async () => ({}) };
  }));
});
afterEach(cleanup);

describe("Accounts page: what is shown", () => {
  it("invites the user to connect a bank when there are no accounts", async () => {
    render(<AccountsContent />);
    expect(await screen.findByText("No accounts yet")).toBeTruthy();
    expect(screen.getByText("0 accounts")).toBeTruthy();
  });

  it("works out net worth from assets and liabilities, leaving retired accounts out", async () => {
    list = [account(1, { balance: "1000.00" }), account(2, { type: "credit", balance: "-250.00" }), account(3, { balance: "999.00", retired: true })];
    render(<AccountsContent />);
    await screen.findByText("Account 1");
    const net = screen.getByText("Net Worth").nextElementSibling!;
    expect(net.textContent).toBe(eur(750));
    expect(screen.getByText("Across 2 active accounts")).toBeTruthy();
    expect(screen.getByText("Assets").nextElementSibling!.textContent).toBe(`+${eur(1000)}`);
    expect(screen.getByText("Liabilities").nextElementSibling!.textContent).toBe(eur(-250));
  });

  it("lists each currency separately when accounts use several", async () => {
    list = [account(1, { balance: "100.00" }), account(2, { balance: "50.00", currency: "USD" })];
    render(<AccountsContent />);
    await screen.findByText("Account 1");
    const net = screen.getByText("Net Worth").nextElementSibling!;
    expect(net.textContent).toContain(eur(100));
    expect(net.textContent).toContain(formatCurrency(50, "USD"));
    expect(net.textContent).toContain("·");
  });

  it("shows retired accounts only when asked, with the way back", async () => {
    list = [account(1), account(3, { name: "Old", retired: true })];
    render(<AccountsContent />);
    await screen.findByText("Account 1");
    expect(screen.queryByText("Old")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Retired accounts \(1\)/ }));
    expect(screen.getByText("Old")).toBeTruthy();
    fireEvent.click(screen.getByTitle("Restore account"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('"Old" restored'));
    expect(body(sent("PATCH", "/api/accounts/3"))).toEqual({ retired: false });
  });

  it("links to the account's transactions, and offers Sync only for bank-linked accounts", async () => {
    list = [account(1, { externalAccountId: "tl-1" }), account(2)];
    render(<AccountsContent />);
    await screen.findByText("Account 1");
    expect(screen.getAllByText("View transactions").map((e) => e.closest("a")!.getAttribute("href"))).toEqual([
      "/transactions?accountId=1", "/transactions?accountId=2",
    ]);
    expect(screen.getAllByTitle("Sync from bank")).toHaveLength(1);
  });
});

describe("Accounts page: changes", () => {
  it("adds an account in the main currency by default, with the type's colour", async () => {
    render(<AccountsContent />);
    await screen.findByText("No accounts yet");
    fireEvent.click(screen.getByRole("button", { name: /Add Manually/ }));
    fireEvent.change(await screen.findByPlaceholderText("e.g. Main Checking"), { target: { value: "Wallet" } });
    fireEvent.change(screen.getByPlaceholderText("0.00"), { target: { value: "12.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Account" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Account added"));
    expect(body(sent("POST", "/api/accounts"))).toEqual({ name: "Wallet", type: "checking", balance: 12.5, color: "#0d9488", currency: "EUR" });
  });

  it("shows the server's reason when adding fails", async () => {
    reply["POST /api/accounts"] = { ok: false, body: { error: "Too many accounts" } };
    render(<AccountsContent />);
    await screen.findByText("No accounts yet");
    fireEvent.click(screen.getByRole("button", { name: /Add Manually/ }));
    fireEvent.change(await screen.findByPlaceholderText("e.g. Main Checking"), { target: { value: "Wallet" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Account" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Too many accounts"));
  });

  it("renames an account and recolours it for its type", async () => {
    list = [account(1)];
    render(<AccountsContent />);
    await screen.findByText("Account 1");
    fireEvent.click(screen.getByTitle("Edit account"));
    const input = await screen.findByDisplayValue("Account 1");
    fireEvent.change(input, { target: { value: "Everyday" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Account updated"));
    expect(body(sent("PATCH", "/api/accounts/1"))).toEqual({ name: "Everyday", type: "checking", color: "#0d9488" });
  });

  it("retires only after confirming", async () => {
    list = [account(1)];
    render(<AccountsContent />);
    await screen.findByText("Account 1");
    fireEvent.click(screen.getByTitle("Retire account"));
    expect(await screen.findByText(/Retire .Account 1.\?/)).toBeTruthy();
    expect(sent("PATCH")).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Retire" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('"Account 1" retired'));
    expect(body(sent("PATCH", "/api/accounts/1"))).toEqual({ retired: true });
  });

  it("deletes only after confirming, and shows why when it fails", async () => {
    list = [account(1)];
    reply["DELETE /api/accounts/1"] = { ok: false, body: { error: "Still in use" } };
    render(<AccountsContent />);
    await screen.findByText("Account 1");
    fireEvent.click(screen.getByTitle("Delete account"));
    expect(await screen.findByText(/This will permanently delete the account/)).toBeTruthy();
    expect(sent("DELETE")).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Still in use"));
  });

  it("syncs a bank-linked account and says how many came in", async () => {
    list = [account(1, { externalAccountId: "tl-1" })];
    reply["POST /api/truelayer/sync"] = { ok: true, body: { newTransactions: 3 } };
    render(<AccountsContent />);
    fireEvent.click(await screen.findByTitle("Sync from bank"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Synced — 3 new transactions"));
    expect(body(sent("POST", "/api/truelayer/sync"))).toEqual({ accountId: 1 });
  });

  it("tells the user to reconnect when the bank session has expired", async () => {
    list = [account(1, { externalAccountId: "tl-1" })];
    reply["POST /api/truelayer/sync"] = { ok: false, body: { code: "TOKEN_EXPIRED" } };
    render(<AccountsContent />);
    fireEvent.click(await screen.findByTitle("Sync from bank"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Bank session expired. Reconnect your bank to sync."));
  });

  it("changes the main currency", async () => {
    render(<AccountsContent />);
    const trigger = await screen.findByLabelText(/Main currency/);
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("option", { name: /^USD/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(body(sent("PATCH", "/api/user/currency"))).toEqual({ currency: "USD" });
    expect(toast.success.mock.calls[0][0]).toMatch(/^Main currency set to USD/);
  });
});
