import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { AddTransactionDialog } from "@/components/add-transaction-dialog";

const saved = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/user/currency") return { ok: true, json: async () => ({ currency: "USD" }) };
      if (url === "/api/categories") return { ok: true, json: async () => [] };
      if (url === "/api/accounts") return { ok: true, json: async () => [] };
      saved(url, init);
      return { ok: true, json: async () => ({}) };
    })
  );
});
afterEach(() => cleanup());

describe("AddTransactionDialog", () => {
  it("sends categoryId and accountId as numbers, which the API schema requires", async () => {
    render(
      <AddTransactionDialog
        open
        onOpenChange={() => {}}
        transaction={{
          id: 7,
          description: "Lunch",
          amount: "12.50",
          type: "expense",
          date: "2026-11-10T00:00:00.000Z",
          categoryId: 20,
          accountId: 8,
        }}
      />
    );

    fireEvent.click(await screen.findByRole("button", { name: /save|update/i }));

    await waitFor(() => expect(saved).toHaveBeenCalled());
    const [url, init] = saved.mock.calls[0];
    expect(url).toBe("/api/transactions/7");
    const body = JSON.parse(init.body);
    expect(body.categoryId).toBe(20);
    expect(body.accountId).toBe(8);
    expect(body.amount).toBe(12.5);
  });

  it("sends null when no category is chosen", async () => {
    render(
      <AddTransactionDialog
        open
        onOpenChange={() => {}}
        transaction={{
          id: 8,
          description: "Cash",
          amount: "5",
          type: "expense",
          date: "2026-11-10T00:00:00.000Z",
          categoryId: null,
          accountId: 8,
        }}
      />
    );

    fireEvent.click(await screen.findByRole("button", { name: /save|update/i }));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(JSON.parse(saved.mock.calls[0][1].body).categoryId).toBeNull();
  });
});
