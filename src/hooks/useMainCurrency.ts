"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * The user's main currency (budgets are set in it). `null` until loaded, so a
 * screen can wait instead of flashing the wrong symbol. `setCurrency` saves a
 * new one and resolves to whether it worked.
 */
export function useMainCurrency() {
  const [currency, setCurrencyState] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/user/currency")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled) setCurrencyState(d?.currency ?? "USD");
      })
      .catch(() => {
        if (!cancelled) setCurrencyState("USD");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setCurrency = useCallback(async (next: string): Promise<boolean> => {
    const res = await fetch("/api/user/currency", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currency: next }),
    });
    if (!res.ok) return false;
    setCurrencyState(next);
    return true;
  }, []);

  return { currency, setCurrency };
}
