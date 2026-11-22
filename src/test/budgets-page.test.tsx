import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/hooks/use-auto-refresh", () => ({ useAutoRefresh: () => {} }));

import { BudgetsContent } from "@/components/budgets-content";

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const now = new Date();
const month = now.getMonth() + 1;
const year = now.getFullYear();
const prevName = MONTHS[(month + 10) % 12];

let budgetsResponse: unknown[] = [];
let copyResponse: { ok: boolean; body: unknown } = { ok: true, body: {} };

beforeEach(() => {
  vi.clearAllMocks();
  budgetsResponse = [];
  copyResponse = { ok: true, body: { copied: 2, skipped: 0, sourceCount: 2 } };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/budgets/copy") return { ok: copyResponse.ok, json: async () => copyResponse.body };
      if (url.startsWith("/api/budgets")) return { ok: true, json: async () => budgetsResponse };
      if (url === "/api/categories") return { ok: true, json: async () => [] };
      throw new Error(`unexpected fetch ${url} ${init?.method ?? ""}`);
    })
  );
});
afterEach(() => cleanup());

const copyButton = () => screen.findByRole("button", { name: new RegExp(`Copy ${prevName}`) });
const copyCalls = () =>
  (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(([u]) => u === "/api/budgets/copy");

describe("Budgets page: copy last month", () => {
  it("sends the month being viewed and reports how many were copied", async () => {
    render(<BudgetsContent />);
    fireEvent.click(await copyButton());

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(JSON.parse(copyCalls()[0][1].body)).toEqual({ month, year });
    expect(toast.success.mock.calls[0][0]).toBe(`Copied 2 budgets from ${prevName}`);
  });

  it("mentions budgets that already existed", async () => {
    copyResponse = { ok: true, body: { copied: 1, skipped: 2, sourceCount: 3 } };
    render(<BudgetsContent />);
    fireEvent.click(await copyButton());

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(toast.success.mock.calls[0][0]).toContain("2 already existed");
  });

  it("says so when there is nothing to copy", async () => {
    copyResponse = { ok: true, body: { copied: 0, skipped: 0, sourceCount: 0 } };
    render(<BudgetsContent />);
    fireEvent.click(await copyButton());

    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(`No budgets in ${prevName} to copy`));
  });

  it("says so when everything already exists", async () => {
    copyResponse = { ok: true, body: { copied: 0, skipped: 3, sourceCount: 3 } };
    render(<BudgetsContent />);
    fireEvent.click(await copyButton());

    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(`All ${prevName} budgets already exist here`));
  });

  it("shows the server's error when the request fails", async () => {
    copyResponse = { ok: false, body: { error: "Failed to copy budgets" } };
    render(<BudgetsContent />);
    fireEvent.click(await copyButton());

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to copy budgets"));
  });

  it("offers the same action as the main call to action in an empty month", async () => {
    render(<BudgetsContent />);

    const cta = await screen.findByRole("button", { name: new RegExp(`Start from ${prevName}`) });
    fireEvent.click(cta);
    await waitFor(() => expect(copyCalls().length).toBe(1));
  });
});
