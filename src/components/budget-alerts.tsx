"use client";

import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { formatCurrency } from "@/lib/format";
import { LEVEL_RANK, type BudgetLevel } from "@/lib/budget-pace";
import type { BudgetAlert } from "@/app/api/budgets/alerts/route";

/** Dispatch this (window event) after spending changes so alerts are re-checked right away. */
export const TRANSACTIONS_CHANGED_EVENT = "finance:transactions-changed";

const CHECK_EVERY_MS = 10 * 60 * 1000;
const STORAGE_KEY = "budget-alerts-notified";
const MAX_INDIVIDUAL_TOASTS = 3;

type Notified = Record<string, BudgetLevel>;

function loadNotified(): Notified {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Notified;
  } catch {
    return {};
  }
}

/**
 * Forgets the alert level of budgets that are no longer in the alerts list
 * (limit raised, spending deleted, new month), so crossing a threshold again
 * warns again. Pure; returns a new object.
 */
export function pruneNotified(notified: Notified, activeBudgetIds: number[]): Notified {
  const active = new Set(activeBudgetIds.map(String));
  return Object.fromEntries(Object.entries(notified).filter(([id]) => active.has(id)));
}

function describe(a: BudgetAlert, currency: string): { message: string; kind: "error" | "warning" } {
  if (a.level === "over") {
    return { kind: "error", message: `${a.category} is over budget by ${formatCurrency(a.spent - a.limit, currency)}` };
  }
  if (a.level === "warning") {
    return {
      kind: "warning",
      message: `${a.category} is at ${a.pct}% of its budget (${formatCurrency(a.spent, currency)} of ${formatCurrency(a.limit, currency)})`,
    };
  }
  const over = a.projected !== null ? Math.max(0, a.projected - a.limit) : 0;
  return {
    kind: "warning",
    message: `${a.category} is on pace to exceed its budget by about ${formatCurrency(over, currency)}`,
  };
}

/**
 * Tells the user, once per budget and level, when a budget gets close to its
 * limit, goes over it, or is on pace to. "Once" is remembered in this browser
 * (localStorage), so reloading does not repeat the same warning, but a budget
 * getting worse (warning -> over) does notify again. Mounted in the app shell.
 */
export function BudgetAlerts() {
  const running = useRef(false);

  const check = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      const res = await fetch("/api/budgets/alerts");
      if (!res.ok) return;
      const { alerts, currency = "USD" }: { alerts: BudgetAlert[]; currency?: string } = await res.json();

      const stored = loadNotified();
      const notified = pruneNotified(stored, alerts.map((a) => a.budgetId));
      const pruned = Object.keys(notified).length !== Object.keys(stored).length;
      const fresh = alerts.filter((a) => LEVEL_RANK[a.level] > LEVEL_RANK[notified[a.budgetId] ?? "ok"]);
      if (fresh.length === 0) {
        if (pruned) localStorage.setItem(STORAGE_KEY, JSON.stringify(notified));
        return;
      }

      for (const a of fresh.slice(0, MAX_INDIVIDUAL_TOASTS)) {
        const { message, kind } = describe(a, currency);
        toast[kind](message);
      }
      const rest = fresh.length - MAX_INDIVIDUAL_TOASTS;
      if (rest > 0) toast.warning(`${rest} more ${rest === 1 ? "budget needs" : "budgets need"} attention. See Budgets.`);

      for (const a of fresh) notified[a.budgetId] = a.level;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(notified));
    } catch {
      // Offline or server restarting: try again at the next check.
    } finally {
      running.current = false;
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(check, 1500); // after the page and BankSync have had a moment
    const id = setInterval(() => {
      if (!document.hidden) check();
    }, CHECK_EVERY_MS);
    const onChanged = () => check();
    window.addEventListener(TRANSACTIONS_CHANGED_EVENT, onChanged);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      window.removeEventListener(TRANSACTIONS_CHANGED_EVENT, onChanged);
    };
  }, [check]);

  return null;
}
