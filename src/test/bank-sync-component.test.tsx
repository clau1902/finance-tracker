import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/components/connect-bank-button", () => ({
  ConnectBankButton: ({ children }: { children: React.ReactNode }) => <button>{children}</button>,
}));

import { BankSync } from "@/components/bank-sync";

const respond = (body: unknown, ok = true) =>
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok, json: async () => body })));

beforeEach(() => vi.clearAllMocks());
afterEach(() => cleanup());

describe("BankSync", () => {
  it("asks the server to sync stale accounts when the app opens", async () => {
    respond({ synced: 0, imported: 0, failed: 0, needsReconnect: [] });
    render(<BankSync />);

    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/truelayer/sync-stale", { method: "POST" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a reconnect banner naming the accounts that need it", async () => {
    respond({ synced: 0, imported: 0, failed: 0, needsReconnect: [{ id: 1, name: "BBVA Checking" }] });
    render(<BankSync />);

    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("BBVA Checking");
    expect(screen.getByText("Reconnect bank")).toBeTruthy();
  });

  it("tells the user when new bank transactions arrived", async () => {
    respond({ synced: 1, imported: 4, failed: 0, needsReconnect: [] });
    render(<BankSync />);

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("4 new transactions from your bank"));
  });

  it("stays quiet when the request fails", async () => {
    respond({}, false);
    render(<BankSync />);

    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
  });
});
