"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import { TRANSACTIONS_CHANGED_EVENT } from "@/components/budget-alerts";
import type { SafeToSpend } from "@/lib/safe-to-spend";

type SafeToSpendResponse = SafeToSpend & { currency?: string };

/** Dashboard card: how much of this month's budgets is still free to spend. */
export function SafeToSpendCard({ currency = "USD" }: { currency?: string }) {
  const [data, setData] = useState<SafeToSpendResponse | null>(null);

  const load = useCallback(() => {
    fetch("/api/budgets/safe-to-spend")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setData(d))
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
    window.addEventListener(TRANSACTIONS_CHANGED_EVENT, load);
    return () => window.removeEventListener(TRANSACTIONS_CHANGED_EVENT, load);
  }, [load]);

  if (!data) return null;

  const money = (n: number) => formatCurrency(n, data.currency ?? currency);

  if (!data.hasBudgets) {
    return (
      <Card className="border-border/60 shadow-sm" data-testid="safe-to-spend">
        <CardContent className="p-4 sm:p-5 flex items-center gap-3">
          <ShieldCheck className="w-5 h-5 text-primary shrink-0" />
          <p className="text-sm text-muted-foreground">
            Set a budget for this month to see how much you can safely spend each day.{" "}
            <Link href="/budgets" className="text-primary font-medium hover:underline">
              Create budgets
            </Link>
          </p>
        </CardContent>
      </Card>
    );
  }

  const nothingLeft = data.leftToSpend <= 0;

  return (
    <Card className="border-border/60 shadow-sm" data-testid="safe-to-spend">
      <CardContent className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Safe to spend</p>
            {nothingLeft ? (
              <p className="mt-1 text-lg font-semibold text-rose-500" data-testid="safe-headline">
                Nothing left in your budgets this month
              </p>
            ) : (
              <>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground" data-testid="safe-headline">
                  {money(data.perDay)}
                  <span className="text-sm font-normal text-muted-foreground"> / day</span>
                </p>
                <p className="mt-1 text-sm text-muted-foreground" data-testid="safe-detail">
                  {money(data.leftToSpend)} left across your budgets{data.reservedForBills > 0 ? " after bills" : ""} for the next {data.daysLeft}{" "}
                  {data.daysLeft === 1 ? "day" : "days"}
                  {data.daysLeft > 1 && <> · about {money(data.next7Days)} over the next {Math.min(7, data.daysLeft)} days</>}
                </p>
              </>
            )}
            {data.reservedForBills > 0 && (
              <p className="mt-1 text-xs text-muted-foreground" data-testid="safe-reserved">
                {money(data.reservedForBills)} already set aside for bills due before month end
              </p>
            )}
            {data.overBy > 0 && (
              <p className="mt-1 text-xs text-rose-500" data-testid="safe-over">
                {money(data.overBy)} over in categories past their limit (not taken from the rest)
              </p>
            )}
            {data.unbudgetedSpent > 0 && (
              <p className="mt-1 text-xs text-muted-foreground" data-testid="safe-unbudgeted">
                {money(data.unbudgetedSpent)} spent this month in categories with no budget
              </p>
            )}
          </div>
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5 text-primary" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
