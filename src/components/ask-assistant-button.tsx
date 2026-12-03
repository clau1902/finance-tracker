"use client";

import { Sparkles } from "lucide-react";
import type { useAskAssistant } from "@/hooks/useAskAssistant";

/** A small button that opens the AI assistant with a ready-made question. Shown only where the assistant exists. */
export function AskAssistantButton({
  assistant,
  question,
  children,
}: {
  assistant: ReturnType<typeof useAskAssistant>;
  question: string;
  children: React.ReactNode;
}) {
  if (!assistant.available) return null;
  return (
    <button
      type="button"
      onClick={() => assistant.ask(question)}
      className="inline-flex items-center gap-1 rounded-md border border-primary/30 px-2 py-1 text-xs text-primary hover:bg-primary/5"
    >
      <Sparkles className="h-3 w-3" aria-hidden="true" />
      {children}
    </button>
  );
}
