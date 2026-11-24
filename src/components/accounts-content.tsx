"use client";

import { useEffect, useState, useCallback } from "react";
import { useAutoRefresh } from "@/hooks/use-auto-refresh";
import { Plus, CreditCard, Landmark, Wallet, TrendingUp, ArrowRight, Pencil, Trash2, RefreshCw, Archive, RotateCcw, ChevronDown, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatCurrency } from "@/lib/format";
import { CURRENCIES, currencySymbol } from "@/lib/currencies";
import { useMainCurrency } from "@/hooks/useMainCurrency";
import { ConnectBankButton } from "@/components/connect-bank-button";


interface Account {
  id: number;
  name: string;
  type: "checking" | "savings" | "credit" | "investment";
  balance: string;
  currency: string;
  color: string;
  createdAt: string;
  externalAccountId?: string | null;
  retired: boolean;
}

const accountIcons = {
  checking: Wallet,
  savings: Landmark,
  credit: CreditCard,
  investment: TrendingUp,
};

const accountColors: Record<string, string> = {
  checking: "#0d9488",
  savings: "#0891b2",
  credit: "#dc2626",
  investment: "#059669",
};

const accountTypeLabels: Record<string, string> = {
  checking: "Checking",
  savings: "Savings",
  credit: "Credit Card",
  investment: "Investment",
};

export function AccountsContent() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const { currency: mainCurrency, setCurrency: saveMainCurrency } = useMainCurrency();
  // "" = use the main currency
  const [form, setForm] = useState({
    name: "",
    type: "checking",
    balance: "",
    currency: "",
  });
  const formCurrency = form.currency || mainCurrency || "USD";

  const handleMainCurrencyChange = async (next: string) => {
    if (await saveMainCurrency(next)) {
      toast.success(`Main currency set to ${next}. Budget limits keep their numbers and now count as ${next}.`);
    } else {
      toast.error("Could not change the main currency");
    }
  };

  const [editAccount, setEditAccount] = useState<Account | null>(null);
  const [editForm, setEditForm] = useState({ name: "", type: "checking" });
  const [editSaving, setEditSaving] = useState(false);
  const [deleteAccount, setDeleteAccount] = useState<Account | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [syncingId, setSyncingId] = useState<number | null>(null);
  const [retireAccount, setRetireAccount] = useState<Account | null>(null);
  const [retiring, setRetiring] = useState(false);
  const [showRetired, setShowRetired] = useState(false);

  const fetchAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/accounts");
      setAccounts(await res.json());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  useAutoRefresh(fetchAccounts, 30_000);

  const activeAccounts = accounts.filter((a) => !a.retired);
  const retiredAccounts = accounts.filter((a) => a.retired);

  // Group balances by currency
  const currencies = [...new Set(activeAccounts.map((a) => a.currency))];
  const multipleCurrencies = currencies.length > 1;

  // Per-currency assets, liabilities, net worth
  const netWorthByCurrency: Record<string, { assets: number; liabilities: number; net: number }> = {};
  for (const cur of currencies) {
    const accs = activeAccounts.filter((a) => a.currency === cur);
    const assets = accs.filter((a) => parseFloat(a.balance) >= 0).reduce((s, a) => s + parseFloat(a.balance), 0);
    const liabilities = accs.filter((a) => parseFloat(a.balance) < 0).reduce((s, a) => s + parseFloat(a.balance), 0);
    netWorthByCurrency[cur] = { assets, liabilities, net: assets + liabilities };
  }

  // Primary currency for icon colour (most accounts)
  const primaryCurrency = currencies.reduce((a, b) =>
    activeAccounts.filter((x) => x.currency === a).length >= activeAccounts.filter((x) => x.currency === b).length ? a : b
  , currencies[0] ?? "USD");
  const primaryNet = netWorthByCurrency[primaryCurrency]?.net ?? 0;

  // Backwards-compat single-currency vars (used below in JSX)
  const assets = netWorthByCurrency[primaryCurrency]?.assets ?? 0;
  const liabilities = netWorthByCurrency[primaryCurrency]?.liabilities ?? 0;
  const totalNetWorth = primaryNet;

  const openEdit = (account: Account) => {
    setEditAccount(account);
    setEditForm({ name: account.name, type: account.type });
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editAccount) return;
    setEditSaving(true);
    try {
      const res = await fetch(`/api/accounts/${editAccount.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editForm.name,
          type: editForm.type,
          color: accountColors[editForm.type] ?? editAccount.color,
        }),
      });
      if (res.ok) {
        setEditAccount(null);
        toast.success("Account updated");
        fetchAccounts();
      } else {
        const data = await res.json();
        toast.error(data.error ?? "Failed to update account");
      }
    } finally {
      setEditSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteAccount) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/accounts/${deleteAccount.id}`, { method: "DELETE" });
      if (res.ok) {
        toast.success(`"${deleteAccount.name}" deleted`);
        setDeleteAccount(null);
        fetchAccounts();
      } else {
        const data = await res.json();
        toast.error(data.error ?? "Failed to delete account");
      }
    } finally {
      setDeleting(false);
    }
  };

  const handleSync = async (account: Account) => {
    setSyncingId(account.id);
    try {
      const res = await fetch("/api/truelayer/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: account.id }),
      });
      const data = await res.json();
      if (res.ok) {
        const msg = data.newTransactions > 0
          ? `Synced — ${data.newTransactions} new transaction${data.newTransactions !== 1 ? "s" : ""}`
          : "Balance updated, no new transactions";
        toast.success(msg);
        fetchAccounts();
      } else if (data.code === "TOKEN_EXPIRED") {
        toast.error("Bank session expired. Reconnect your bank to sync.");
      } else {
        toast.error(data.error ?? "Sync failed");
      }
    } finally {
      setSyncingId(null);
    }
  };

  const handleRetire = async () => {
    if (!retireAccount) return;
    setRetiring(true);
    try {
      const res = await fetch(`/api/accounts/${retireAccount.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ retired: true }),
      });
      if (res.ok) {
        toast.success(`"${retireAccount.name}" retired`);
        setRetireAccount(null);
        fetchAccounts();
      } else {
        const data = await res.json();
        toast.error(data.error ?? "Failed to retire account");
      }
    } finally {
      setRetiring(false);
    }
  };

  const handleRestore = async (account: Account) => {
    const res = await fetch(`/api/accounts/${account.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ retired: false }),
    });
    if (res.ok) {
      toast.success(`"${account.name}" restored`);
      fetchAccounts();
    } else {
      toast.error("Failed to restore account");
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          type: form.type,
          balance: parseFloat(form.balance || "0"),
          color: accountColors[form.type] ?? "#64748b",
          currency: formCurrency,
        }),
      });
      if (res.ok) {
        setDialogOpen(false);
        setForm({ name: "", type: "checking", balance: "", currency: "" });
        toast.success("Account added");
        fetchAccounts();
      } else {
        const data = await res.json();
        toast.error(data.error ?? "Failed to add account");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Accounts</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {accounts.length} account{accounts.length !== 1 ? "s" : ""}
          </p>
          {mainCurrency && (
            <div className="flex items-center gap-2 mt-2 text-xs text-muted-foreground">
              <label htmlFor="main-currency">Main currency (used for budgets)</label>
              <Select value={mainCurrency} onValueChange={handleMainCurrencyChange}>
                <SelectTrigger id="main-currency" className="h-7 w-24 text-xs">
                  {/* Only the code when closed; the list shows code and name. */}
                  <SelectValue>{mainCurrency}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {CURRENCIES.map((c) => (
                    <SelectItem key={c.code} value={c.code}>
                      {c.code} · {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <ConnectBankButton variant="outline" className="gap-2 flex-1 sm:flex-none justify-center">
            Connect Bank
          </ConnectBankButton>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button className="gap-2 flex-1 sm:flex-none justify-center">
              <Plus className="w-4 h-4" />
              Add Manually
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>New Account</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSave} className="space-y-4 mt-2">
              <div className="space-y-1.5">
                <Label>Account Name</Label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Main Checking"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label>Account Type</Label>
                <Select
                  value={form.type}
                  onValueChange={(v) => setForm({ ...form, type: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="checking">Checking</SelectItem>
                    <SelectItem value="savings">Savings</SelectItem>
                    <SelectItem value="credit">Credit Card</SelectItem>
                    <SelectItem value="investment">Investment</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="account-currency">Currency</Label>
                <Select value={formCurrency} onValueChange={(v) => setForm({ ...form, currency: v })}>
                  <SelectTrigger id="account-currency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CURRENCIES.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.code} · {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Current Balance ({currencySymbol(formCurrency)})</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={form.balance}
                  onChange={(e) => setForm({ ...form, balance: e.target.value })}
                  placeholder="0.00"
                />
              </div>
              <Button type="submit" className="w-full" disabled={saving}>
                {saving ? "Saving..." : "Add Account"}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
        </div>
      </div>

      {/* Edit Account Dialog */}
      <Dialog open={!!editAccount} onOpenChange={(open) => { if (!open) setEditAccount(null); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Edit Account</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleEditSave} className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <Label>Account Name</Label>
              <Input
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label>Account Type</Label>
              <Select
                value={editForm.type}
                onValueChange={(v) => setEditForm({ ...editForm, type: v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="checking">Checking</SelectItem>
                  <SelectItem value="savings">Savings</SelectItem>
                  <SelectItem value="credit">Credit Card</SelectItem>
                  <SelectItem value="investment">Investment</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button type="submit" className="w-full" disabled={editSaving}>
              {editSaving ? "Saving..." : "Save Changes"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog open={!!deleteAccount} onOpenChange={(open) => { if (!open) setDeleteAccount(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &ldquo;{deleteAccount?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the account, all its transactions and any savings goals that follow it. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-500 hover:bg-rose-600"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Retire confirmation */}
      <AlertDialog open={!!retireAccount} onOpenChange={(open) => { if (!open) setRetireAccount(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Retire &ldquo;{retireAccount?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              The account will be hidden from your active list and excluded from net worth. Transactions are kept. You can restore it at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-amber-500 hover:bg-amber-600"
              onClick={handleRetire}
              disabled={retiring}
            >
              {retiring ? "Retiring..." : "Retire"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Net Worth Card */}
      <Card className="border-border/60 shadow-sm bg-gradient-to-br from-primary/5 to-primary/10">
        <CardContent className="p-5">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            Net Worth
          </p>
          <p
            className={`text-3xl font-bold mt-1 break-words ${
              totalNetWorth >= 0 ? "text-foreground" : "text-rose-500"
            }`}
          >
            {multipleCurrencies ? (
              <span className="text-xl flex flex-wrap gap-x-1 gap-y-0.5">
                {Object.entries(netWorthByCurrency).map(([cur, { net }], i) => (
                  <span key={cur} className="flex items-center gap-1">
                    {i > 0 && <span className="text-muted-foreground">·</span>}
                    <span className={net < 0 ? "text-rose-500" : ""}>{formatCurrency(net, cur)}</span>
                  </span>
                ))}
              </span>
            ) : (
              formatCurrency(totalNetWorth, primaryCurrency)
            )}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Across {activeAccounts.length} active account{activeAccounts.length !== 1 ? "s" : ""}
          </p>
          {activeAccounts.length > 0 && (
            <div className="flex items-center gap-5 mt-3 pt-3 border-t border-border/20">
              <div>
                <p className="text-xs text-muted-foreground">Assets</p>
                <p className="text-sm font-semibold text-emerald-600">
                  {multipleCurrencies
                    ? Object.entries(netWorthByCurrency).filter(([, v]) => v.assets > 0).map(([cur, v]) => `+${formatCurrency(v.assets, cur)}`).join(" · ")
                    : `+${formatCurrency(assets, primaryCurrency)}`}
                </p>
              </div>
              {Object.values(netWorthByCurrency).some((v) => v.liabilities < 0) && (
                <div>
                  <p className="text-xs text-muted-foreground">Liabilities</p>
                  <p className="text-sm font-semibold text-rose-500">
                    {multipleCurrencies
                      ? Object.entries(netWorthByCurrency).filter(([, v]) => v.liabilities < 0).map(([cur, v]) => formatCurrency(v.liabilities, cur)).join(" · ")
                      : formatCurrency(liabilities, primaryCurrency)}
                  </p>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Accounts Grid */}
      {loading ? (
        <div className="text-center py-12 text-muted-foreground text-sm">Loading...</div>
      ) : activeAccounts.length === 0 && retiredAccounts.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground">
          <div className="w-12 h-12 rounded-2xl bg-secondary flex items-center justify-center mx-auto mb-3">
            <Wallet className="w-6 h-6 opacity-40" />
          </div>
          <p className="font-medium text-foreground">No accounts yet</p>
          <p className="text-sm mt-1">Connect your bank or add an account manually</p>
          <div className="flex items-center justify-center gap-2 mt-4">
            <ConnectBankButton variant="default" className="gap-2">
              Connect Bank
            </ConnectBankButton>
          </div>
        </div>
      ) : (
        <>
          {activeAccounts.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {activeAccounts.map((account) => {
                const balance = parseFloat(account.balance);
                const Icon = accountIcons[account.type] ?? Wallet;
                const isNegative = balance < 0;

                return (
                  <Card
                    key={account.id}
                    className="border-border/60 shadow-sm hover:shadow-md transition-shadow"
                  >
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
                            onClick={() => openEdit(account)}
                            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                            title="Edit account"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setRetireAccount(account)}
                            className="p-1.5 rounded-lg text-muted-foreground hover:text-amber-500 hover:bg-amber-50 transition-colors"
                            title="Retire account"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setDeleteAccount(account)}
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
                            onClick={() => handleSync(account)}
                            disabled={syncingId === account.id}
                            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors disabled:opacity-50"
                            title="Sync from bank"
                          >
                            <RefreshCw className={`w-3 h-3 ${syncingId === account.id ? "animate-spin" : ""}`} />
                            {syncingId === account.id ? "Syncing..." : "Sync"}
                          </button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          {/* Retired accounts */}
          {retiredAccounts.length > 0 && (
            <div>
              <button
                onClick={() => setShowRetired((v) => !v)}
                className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors mb-3"
              >
                {showRetired ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                <Archive className="w-3.5 h-3.5" />
                Retired accounts ({retiredAccounts.length})
              </button>
              {showRetired && (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {retiredAccounts.map((account) => {
                    const balance = parseFloat(account.balance);
                    const Icon = accountIcons[account.type] ?? Wallet;

                    return (
                      <Card
                        key={account.id}
                        className="border-border/40 shadow-sm opacity-60"
                      >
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
                                onClick={() => handleRestore(account)}
                                className="p-1.5 rounded-lg text-muted-foreground hover:text-emerald-600 hover:bg-emerald-50 transition-colors"
                                title="Restore account"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setDeleteAccount(account)}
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
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
