import { Zap } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import type { AccountBreakdownRow, TransactionTotals } from "@/lib/transactions-view";

/** Income, expenses and net of what is listed: one row per currency, or three cards when there is one. */
export function SummaryBar({ totals }: { totals: TransactionTotals }) {
  const { isMultiCurrency, currencies, currencyTotals, totalIncome, totalExpense } = totals;

  if (isMultiCurrency) {
    return (
      <div className="border border-border/60 rounded-xl overflow-hidden">
        <div className="grid grid-cols-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide px-4 py-2 bg-secondary/40 border-b border-border/40">
          <span>Income</span>
          <span>Expenses</span>
          <span>Net</span>
        </div>
        {currencies.map((cur) => {
          const { income, expense } = currencyTotals[cur];
          const net = income - expense;
          return (
            <div key={cur} className="grid grid-cols-3 px-4 py-2.5 border-b border-border/30 last:border-0 text-sm">
              <span className="font-semibold text-emerald-600">+{formatCurrency(income, cur)}</span>
              <span className="font-semibold text-rose-500">-{formatCurrency(expense, cur)}</span>
              <span className={`font-semibold ${net >= 0 ? "text-emerald-600" : "text-rose-500"}`}>
                {net >= 0 ? "+" : ""}{formatCurrency(net, cur)}
              </span>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div className="min-w-0 bg-emerald-50 border border-emerald-200/60 rounded-xl p-3.5 dark:bg-emerald-950/40 dark:border-emerald-900/50">
        <p className="text-xs text-emerald-700 font-medium dark:text-emerald-400">Total Income</p>
        <p className="text-lg font-semibold text-emerald-700 mt-0.5 dark:text-emerald-400">
          +{formatCurrency(totalIncome, currencies[0] ?? "USD")}
        </p>
      </div>
      <div className="min-w-0 bg-rose-50 border border-rose-200/60 rounded-xl p-3.5 dark:bg-rose-950/40 dark:border-rose-900/50">
        <p className="text-xs text-rose-600 font-medium dark:text-rose-400">Total Expenses</p>
        <p className="text-lg font-semibold text-rose-600 mt-0.5 dark:text-rose-400">
          -{formatCurrency(totalExpense, currencies[0] ?? "USD")}
        </p>
      </div>
      <div className="min-w-0 bg-secondary border border-border/60 rounded-xl p-3.5">
        <p className="text-xs text-muted-foreground font-medium">Net</p>
        <p
          className={`text-lg font-semibold mt-0.5 ${
            totalIncome - totalExpense >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
          }`}
        >
          {totalIncome - totalExpense >= 0 ? "+" : ""}
          {formatCurrency(totalIncome - totalExpense, currencies[0] ?? "USD")}
        </p>
      </div>
    </div>
  );
}

export function AccountBreakdown({ rows }: { rows: AccountBreakdownRow[] }) {
  return (
    <div className="border border-border/60 rounded-xl overflow-hidden">
      <div className="px-4 py-2.5 bg-secondary/40 border-b border-border/40">
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
          Breakdown by account
        </span>
      </div>
      <div className="flex items-center gap-3 px-4 py-2 text-xs font-semibold text-muted-foreground uppercase tracking-wide bg-secondary/20 border-b border-border/40">
        <span className="flex-1">Account</span>
        <span className="hidden sm:block w-28 text-right">Income</span>
        <span className="hidden sm:block w-28 text-right">Expenses</span>
        <span className="w-24 text-right">Net</span>
      </div>
      <div className="divide-y divide-border/40">
        {rows.map(({ account, income, expense, net, currency }) => (
          <div key={account.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
            <div className="flex items-center gap-1.5 flex-1 min-w-0">
              <span className="font-medium truncate">{account.name}</span>
              {account.externalAccountId && (
                <span className="hidden xs:flex items-center gap-0.5 text-xs font-medium px-1.5 py-0.5 rounded-full bg-primary/10 text-primary flex-shrink-0">
                  <Zap className="w-2.5 h-2.5" />
                  TrueLayer
                </span>
              )}
            </div>
            <span className="hidden sm:block text-emerald-600 tabular-nums w-28 text-right">
              +{formatCurrency(income, currency)}
            </span>
            <span className="hidden sm:block text-rose-500 tabular-nums w-28 text-right">
              -{formatCurrency(expense, currency)}
            </span>
            <span
              className={`tabular-nums w-24 text-right font-semibold ${
                net >= 0 ? "text-emerald-600" : "text-rose-500"
              }`}
            >
              {net >= 0 ? "+" : ""}{formatCurrency(net, currency)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
