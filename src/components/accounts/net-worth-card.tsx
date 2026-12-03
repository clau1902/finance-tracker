import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import type { NetWorth } from "@/lib/accounts-view";

export function NetWorthCard({ netWorth, activeCount }: { netWorth: NetWorth; activeCount: number }) {
  const { multipleCurrencies, byCurrency, primaryCurrency, assets, liabilities, net } = netWorth;
  return (
    <Card className="border-border/60 shadow-sm bg-gradient-to-br from-primary/5 to-primary/10">
      <CardContent className="p-5">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
          Net Worth
        </p>
        <p
          className={`text-3xl font-bold mt-1 break-words ${
            net >= 0 ? "text-foreground" : "text-rose-500"
          }`}
        >
          {multipleCurrencies ? (
            <span className="text-xl flex flex-wrap gap-x-1 gap-y-0.5">
              {Object.entries(byCurrency).map(([cur, { net }], i) => (
                <span key={cur} className="flex items-center gap-1">
                  {i > 0 && <span className="text-muted-foreground">·</span>}
                  <span className={net < 0 ? "text-rose-500" : ""}>{formatCurrency(net, cur)}</span>
                </span>
              ))}
            </span>
          ) : (
            formatCurrency(net, primaryCurrency)
          )}
        </p>
        <p className="text-xs text-muted-foreground mt-1">
          Across {activeCount} active account{activeCount !== 1 ? "s" : ""}
        </p>
        {activeCount > 0 && (
          <div className="flex items-center gap-5 mt-3 pt-3 border-t border-border/20">
            <div>
              <p className="text-xs text-muted-foreground">Assets</p>
              <p className="text-sm font-semibold text-emerald-600">
                {multipleCurrencies
                  ? Object.entries(byCurrency).filter(([, v]) => v.assets > 0).map(([cur, v]) => `+${formatCurrency(v.assets, cur)}`).join(" · ")
                  : `+${formatCurrency(assets, primaryCurrency)}`}
              </p>
            </div>
            {Object.values(byCurrency).some((v) => v.liabilities < 0) && (
              <div>
                <p className="text-xs text-muted-foreground">Liabilities</p>
                <p className="text-sm font-semibold text-rose-500">
                  {multipleCurrencies
                    ? Object.entries(byCurrency).filter(([, v]) => v.liabilities < 0).map(([cur, v]) => formatCurrency(v.liabilities, cur)).join(" · ")
                    : formatCurrency(liabilities, primaryCurrency)}
                </p>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
