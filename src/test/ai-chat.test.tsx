import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";

const chat = vi.hoisted(() => ({ error: undefined as Error | undefined }));
vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({ messages: [], sendMessage: vi.fn(), status: "ready", error: chat.error }),
}));

import { AiChat } from "@/components/ai-chat";

let setting = { available: true, enabled: true };
let patchOk = true;
const calls = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls as [string, RequestInit | undefined][];

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  setting = { available: true, enabled: true };
  patchOk = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== "/api/user/ai") throw new Error(`unexpected ${url}`);
    if (init?.method === "PATCH") {
      if (!patchOk) return { ok: false, json: async () => ({ error: "nope" }) };
      setting = { ...setting, enabled: JSON.parse(String(init.body)).enabled };
      return { ok: true, json: async () => setting };
    }
    return { ok: true, json: async () => setting };
  }));
});
afterEach(() => {
  cleanup();
  chat.error = undefined;
});

const open = async () => {
  render(<AiChat />);
  fireEvent.click(await screen.findByLabelText("Open AI assistant"));
};

describe("AI assistant panel: when the user has agreed", () => {
  it("tells people what is sent to the AI service, and what never is", async () => {
    await open();
    const note = screen.getByTestId("ai-privacy-note").textContent ?? "";
    expect(note).toContain("Anthropic");
    expect(note).toContain("questions");
    expect(note).toMatch(/Never your password or bank login/);
  });

  it("offers the saving question first", async () => {
    await open();
    expect(screen.getAllByRole("button").some((b) => b.textContent === "Where could I spend less?")).toBe(true);
    expect(screen.queryByTestId("ai-consent")).toBeNull();
  });

  it("shows a friendly message instead of the provider's error", async () => {
    chat.error = new Error('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}');
    await open();
    expect(screen.getByText("The assistant is unavailable right now. Please try again later.")).toBeTruthy();
    expect(screen.queryByText(/x-api-key/)).toBeNull();
  });
});

describe("AI assistant panel: availability and consent", () => {
  it("is not shown at all when there is no AI key on this installation", async () => {
    setting = { available: false, enabled: false };
    render(<AiChat />);
    await waitFor(() => expect(calls().length).toBeGreaterThan(0));
    expect(screen.queryByLabelText("Open AI assistant")).toBeNull();
  });

  it("is not shown if the setting cannot be loaded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    render(<AiChat />);
    await waitFor(() => expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(0));
    expect(screen.queryByLabelText("Open AI assistant")).toBeNull();
  });

  it("asks first, and offers no chat, until the user agrees", async () => {
    setting = { available: true, enabled: false };
    await open();
    const consent = screen.getByTestId("ai-consent");
    expect(consent.textContent).toContain("Anthropic");
    expect(consent.textContent).toContain("merchant names, amounts, categories, balances");
    expect(consent.textContent).toMatch(/password, email address and bank login never are/);
    expect(screen.queryByPlaceholderText("Ask about your finances…")).toBeNull();
    expect(screen.queryByText("Where could I spend less?")).toBeNull();
    expect(calls().some(([, i]) => i?.method === "PATCH")).toBe(false);
  });

  it("turns the assistant on when the user agrees, then shows the chat", async () => {
    setting = { available: true, enabled: false };
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Turn on the assistant" }));
    expect(await screen.findByPlaceholderText("Ask about your finances…")).toBeTruthy();
    const patch = calls().find(([, i]) => i?.method === "PATCH")!;
    expect(JSON.parse(String(patch[1]!.body))).toEqual({ enabled: true });
    expect(screen.queryByTestId("ai-consent")).toBeNull();
  });

  it("does not turn it on when the user says not now", async () => {
    setting = { available: true, enabled: false };
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(calls().some(([, i]) => i?.method === "PATCH")).toBe(false);
    await waitFor(() => expect(screen.queryByTestId("ai-consent")).toBeNull());
  });

  it("keeps asking and shows why when turning it on fails", async () => {
    setting = { available: true, enabled: false };
    patchOk = false;
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Turn on the assistant" }));
    expect((await screen.findByRole("alert")).textContent).toBe("nope");
    expect(screen.getByTestId("ai-consent")).toBeTruthy();
  });

  it("follows a change made on the Settings page", async () => {
    await open();
    expect(screen.queryByTestId("ai-consent")).toBeNull();
    setting = { available: true, enabled: false };
    window.dispatchEvent(new Event("ai-assistant-setting-changed"));
    expect(await screen.findByTestId("ai-consent")).toBeTruthy();
  });
});

it("keeps an oversized question available to edit and explains the limit", async () => {
  await open();
  const field = screen.getByPlaceholderText("Ask about your finances…") as HTMLInputElement;
  fireEvent.change(field, { target: { value: "x".repeat(2001) } });
  fireEvent.submit(field.form!);
  expect(field.value.length).toBe(2001);
  expect(screen.getByRole("alert").textContent).toContain("2000 characters");
  fireEvent.change(field, { target: { value: "Shorter question" } });
  expect(screen.queryByRole("alert")).toBeNull();
});
