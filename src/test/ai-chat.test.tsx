import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

const chat = vi.hoisted(() => ({ error: undefined as Error | undefined }));
vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({ messages: [], sendMessage: vi.fn(), status: "ready", error: chat.error }),
}));

import { AiChat } from "@/components/ai-chat";

const open = () => {
  Element.prototype.scrollIntoView = vi.fn();
  render(<AiChat />);
  fireEvent.click(screen.getByLabelText("Open AI assistant"));
};
afterEach(() => {
  cleanup();
  chat.error = undefined;
});

describe("AI assistant panel", () => {
  it("tells people what is sent to the AI service, and what never is", () => {
    open();
    const note = screen.getByTestId("ai-privacy-note").textContent ?? "";
    expect(note).toContain("Anthropic");
    expect(note).toContain("questions");
    expect(note).toMatch(/Never your password or bank login/);
  });

  it("offers the saving question first", () => {
    open();
    expect(screen.getAllByRole("button").some((b) => b.textContent === "Where could I spend less?")).toBe(true);
  });

  it("shows a friendly message instead of the provider's error", () => {
    chat.error = new Error('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}');
    open();
    expect(screen.getByText("The assistant is unavailable right now. Please try again later.")).toBeTruthy();
    expect(screen.queryByText(/x-api-key/)).toBeNull();
  });
});
