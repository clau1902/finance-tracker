"use client";

import { useCallback, useEffect, useState } from "react";

/** "unavailable": no AI key on this installation. "off": the user has not agreed. */
export type AiAssistantState = "loading" | "unavailable" | "off" | "on";

const CHANGED = "ai-assistant-setting-changed";

/**
 * The AI assistant's state for the signed-in user. Every place that uses it
 * (the chat panel, the Settings page) stays in step: changing it in one
 * refreshes the others.
 */
export function useAiAssistant() {
  const [state, setState] = useState<AiAssistantState>("loading");

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      fetch("/api/user/ai")
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error("failed"))))
        .then((data) => {
          if (!cancelled) setState(!data.available ? "unavailable" : data.enabled ? "on" : "off");
        })
        .catch(() => {
          if (!cancelled) setState("unavailable");
        });
    };
    refresh();
    window.addEventListener(CHANGED, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(CHANGED, refresh);
    };
  }, []);

  /** Turns the assistant on or off. Resolves to an error message, or null when it worked. */
  const setEnabled = useCallback(async (enabled: boolean): Promise<string | null> => {
    try {
      const res = await fetch("/api/user/ai", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return data.error ?? "Could not change the assistant setting";
      }
      setState(enabled ? "on" : "off");
      window.dispatchEvent(new Event(CHANGED));
      return null;
    } catch {
      return "Could not change the assistant setting";
    }
  }, []);

  return { state, setEnabled };
}
