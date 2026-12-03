"use client";

import { useCallback } from "react";
import { useAiAssistant } from "@/hooks/useAiAssistant";

/** Sent by the "ask the assistant" buttons; the chat panel listens for it. */
export const ASK_ASSISTANT_EVENT = "ai-assistant-ask";

/**
 * Lets a page offer a ready-made question ("Why am I over budget?"). Use it once per
 * page and pass the result down, so the page asks the server about the assistant only once.
 * `available` is false when this installation has no AI key; it stays true when the user
 * has not agreed yet, because pressing the button then just opens the panel, which asks them first.
 */
export function useAskAssistant() {
  const { state } = useAiAssistant();
  const ask = useCallback((question: string) => {
    window.dispatchEvent(new CustomEvent(ASK_ASSISTANT_EVENT, { detail: { question } }));
  }, []);
  return { available: state === "on" || state === "off", ask };
}
