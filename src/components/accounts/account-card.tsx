import Link from "next/link";
import { ArrowRight, Pencil, Trash2, RefreshCw, Archive, RotateCcw, CreditCard, Landmark, Wallet, TrendingUp } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import { accountTypeLabels, type Account } from "@/lib/accounts-view";

const accountIcons = {
  checking: Wallet,
  savings: Landmark,
  credit: CreditCard,
  investment: TrendingUp,
};

/** An account that is in use, with its edit, retire, delete and sync buttons. */
export function AccountCard({
  account,
  syncing,
  onEdit,
  onRetire,
  onDelete,
  onSync,
}: {
  account: Account;
  syncing: boolean;
  onEdit: (account: Account) => void;
  onRetire: (account: Account) => void;
  onDelete: (account: Account) => void;
  onSync: (account: Account) => void;
}) {
  const balance = parseFloat(account.balance);
  const Icon = accountIcons[account.type] ?? Wallet;
  const isNegative = balance < 0;

  return (
    <Card className="border-border/60 shadow-sm hover:shadow-md transition-shadow">
      <CardContent className="p-5">
        <div className="flex items-start justify-between mb-4">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center"
            style={{ backgroundColor: account.color + "22" }}
          >
            <Icon
              className="w-5 h-5"
              style={{ color: account.color }}
            />
          </div>
          <div className="flex items-center gap-1">
            <span
              className="text-xs font-medium px-2 py-0.5 rounded-full capitalize"
              style={{
                backgroundColor: account.color + "18",
                color: account.color,
              }}
            >
              {accountTypeLabels[account.type] ?? account.type}
            </span>
            <button
              onClick={() => onEdit(account)}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              title="Edit account"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onRetire(account)}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-amber-500 hover:bg-amber-50 transition-colors"
              title="Retire account"
            >
              <Archive className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onDelete(account)}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-rose-500 hover:bg-rose-50 transition-colors"
              title="Delete account"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <p className="text-sm font-medium text-muted-foreground">
          {account.name}
        </p>
        <p
          className={`text-2xl font-bold mt-1 ${
            isNegative ? "text-rose-500" : "text-foreground"
          }`}
        >
          {formatCurrency(balance, account.currency)}
        </p>
        <div className="mt-3 flex items-center justify-between">
          <Link
            href={`/transactions?accountId=${account.id}`}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors"
          >
            View transactions
            <ArrowRight className="w-3 h-3" />
          </Link>
          {account.externalAccountId && (
            <button
              onClick={() => onSync(account)}
              disabled={syncing}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors disabled:opacity-50"
              title="Sync from bank"
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Syncing..." : "Sync"}
            </button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** An account that was retired: dimmed, with a way to restore or delete it. */
export function RetiredAccountCard({
  account,
  onRestore,
  onDelete,
}: {
  account: Account;
  onRestore: (account: Account) => void;
  onDelete: (account: Account) => void;
}) {
  const balance = parseFloat(account.balance);
  const Icon = accountIcons[account.type] ?? Wallet;

  return (
    <Card className="border-border/40 shadow-sm opacity-60">
      <CardContent className="p-5">
        <div className="flex items-start justify-between mb-4">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center"
            style={{ backgroundColor: account.color + "14" }}
          >
            <Icon className="w-5 h-5 text-muted-foreground" />
          </div>
          <div className="flex items-center gap-1">
            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-secondary text-muted-foreground">
              Retired
            </span>
            <button
              onClick={() => onRestore(account)}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-emerald-600 hover:bg-emerald-50 transition-colors"
              title="Restore account"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onDelete(account)}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-rose-500 hover:bg-rose-50 transition-colors"
              title="Delete account"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <p className="text-sm font-medium text-muted-foreground">
          {account.name}
        </p>
        <p className="text-2xl font-bold mt-1 text-muted-foreground">
          {formatCurrency(balance, account.currency)}
        </p>
        <div className="mt-3">
          <Link
            href={`/transactions?accountId=${account.id}`}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors"
          >
            View transactions
            <ArrowRight className="w-3 h-3" />
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
