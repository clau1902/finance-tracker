"use client";

import { useEffect, useState } from "react";
import { Repeat, AlertTriangle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency } from "@/lib/format";
import { useMainCurrency } from "@/hooks/useMainCurrency";
import type { RecurringPayment } from "@/lib/recurring";

interface Response {
  items: RecurringPayment[];
  monthlyExpenses: Record<string, number>;
  monthlyIncome: Record<string, number>;
}

const FREQUENCY_LABEL: Record<RecurringPayment["frequency"], string> = {
  weekly: "Every week",
  biweekly: "Every 2 weeks",
  monthly: "Every month",
};

function formatDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function Totals({ map, fallbackCurrency }: { map: Record<string, number>; fallbackCurrency: string }) {
  const entries = Object.entries(map);
  if (entries.length === 0) return <span className="text-2xl font-semibold">{formatCurrency(0, fallbackCurrency)}</span>;
  return (
    <div className="space-y-0.5">
      {entries.map(([cur, v], i) => (
        <p key={cur} className={`font-semibold tabular-nums ${i === 0 ? "text-2xl" : "text-sm text-muted-foreground"}`}>
          {formatCurrency(v, cur)}
        </p>
      ))}
    </div>
  );
}

function Row({ p }: { p: RecurringPayment }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border/50 last:border-0" data-testid="recurring-row">
      <div className="min-w-0">
        <p className="text-sm font-medium truncate">{p.name}</p>
        <p className="text-xs text-muted-foreground">
          {FREQUENCY_LABEL[p.frequency]}
          {p.categoryName ? ` · ${p.categoryName}` : ""} · seen {p.occurrences} times
        </p>
      </div>
      <div className="text-right shrink-0">
        <p className="text-sm font-semibold tabular-nums">
          {p.amountVaries ? "about " : ""}
          {formatCurrency(p.amount, p.currency)}
        </p>
        {p.status === "late" ? (
          <p className="text-xs text-amber-600 flex items-center justify-end gap-1" data-testid="late">
            <AlertTriangle className="w-3 h-3" /> was due {formatDay(p.nextDate)}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">next {formatDay(p.nextDate)}</p>
        )}
      </div>
    </div>
  );
}

function Section({ title, items, empty }: { title: string; items: RecurringPayment[]; empty: string }) {
  return (
    <section>
      <h2 className="text-sm font-medium text-muted-foreground uppercase tracking-wider mb-2">{title}</h2>
      <Card className="border-border/60 shadow-sm">
        <CardContent className="p-0">
          {items.length === 0 ? <p className="p-4 text-sm text-muted-foreground">{empty}</p> : items.map((p) => <Row key={p.key} p={p} />)}
        </CardContent>
      </Card>
    </section>
  );
}

export function RecurringContent() {
  const { currency } = useMainCurrency();
  const mainCurrency = currency ?? "USD";
  const [data, setData] = useState<Response | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetch("/api/recurring")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setData)
      .catch(() => setFailed(true));
  }, []);

  if (failed) return <div className="p-6 text-sm text-muted-foreground">Could not load recurring payments.</div>;
  if (!data) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const bills = data.items.filter((p) => p.type === "expense");
  const income = data.items.filter((p) => p.type === "income");

  return (
    <div className="p-6 space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-semibold text-foreground flex items-center gap-2">
          <Repeat className="w-5 h-5 text-primary" /> Recurring
        </h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Found automatically in your last six months of transactions: three or more payments at a steady weekly, biweekly or monthly rhythm.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Card className="border-border/60 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Bills &amp; subscriptions</p>
            <div className="mt-1" data-testid="monthly-expenses">
              <Totals map={data.monthlyExpenses} fallbackCurrency={mainCurrency} />
            </div>
            <p className="text-xs text-muted-foreground mt-1">per month</p>
          </CardContent>
        </Card>
        <Card className="border-border/60 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Regular income</p>
            <div className="mt-1" data-testid="monthly-income">
              <Totals map={data.monthlyIncome} fallbackCurrency={mainCurrency} />
            </div>
            <p className="text-xs text-muted-foreground mt-1">per month</p>
          </CardContent>
        </Card>
      </div>

      {data.items.length === 0 ? (
        <Card className="border-border/60 shadow-sm">
          <CardContent className="p-6 text-sm text-muted-foreground" data-testid="recurring-empty">
            Nothing recurring found yet. It needs at least three payments to the same place at a steady rhythm, so connect a bank (or add a few months of history) and it will appear here.
          </CardContent>
        </Card>
      ) : (
        <>
          <Section title="Bills & subscriptions" items={bills} empty="No recurring bills found." />
          <Section title="Regular income" items={income} empty="No regular income found." />
          <p className="text-xs text-muted-foreground">
            Yearly and quarterly payments are not detected. Amounts marked <Badge variant="outline" className="mx-0.5">about</Badge> change from month to month.
          </p>
        </>
      )}
    </div>
  );
}
