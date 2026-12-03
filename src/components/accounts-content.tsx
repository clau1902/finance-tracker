"use client";

import { useEffect, useState, useCallback } from "react";
import { useAutoRefresh } from "@/hooks/use-auto-refresh";
import { Wallet, Archive, ChevronDown, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CURRENCIES } from "@/lib/currencies";
import { useMainCurrency } from "@/hooks/useMainCurrency";
import { ConnectBankButton } from "@/components/connect-bank-button";
import { NetWorthCard } from "@/components/accounts/net-worth-card";
import { AccountCard, RetiredAccountCard } from "@/components/accounts/account-card";
import {
  DeleteAccountDialog,
  EditAccountDialog,
  NewAccountDialog,
  RetireAccountDialog,
} from "@/components/accounts/account-dialogs";
import { computeNetWorth, type Account } from "@/lib/accounts-view";

export function AccountsContent() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const { currency: mainCurrency, setCurrency: saveMainCurrency } = useMainCurrency();

  const handleMainCurrencyChange = async (next: string) => {
    if (await saveMainCurrency(next)) {
      toast.success(`Main currency set to ${next}. Budget limits keep their numbers and now count as ${next}.`);
    } else {
      toast.error("Could not change the main currency");
    }
  };

  const [editAccount, setEditAccount] = useState<Account | null>(null);
  const [deleteAccount, setDeleteAccount] = useState<Account | null>(null);
  const [retireAccount, setRetireAccount] = useState<Account | null>(null);
  const [syncingId, setSyncingId] = useState<number | null>(null);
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
  const netWorth = computeNetWorth(activeAccounts);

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
          <NewAccountDialog mainCurrency={mainCurrency} onAdded={fetchAccounts} />
        </div>
      </div>

      <EditAccountDialog account={editAccount} onClose={() => setEditAccount(null)} onSaved={fetchAccounts} />
      <DeleteAccountDialog account={deleteAccount} onClose={() => setDeleteAccount(null)} onDeleted={fetchAccounts} />
      <RetireAccountDialog account={retireAccount} onClose={() => setRetireAccount(null)} onRetired={fetchAccounts} />

      <NetWorthCard netWorth={netWorth} activeCount={activeAccounts.length} />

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
              {activeAccounts.map((account) => (
                <AccountCard
                  key={account.id}
                  account={account}
                  syncing={syncingId === account.id}
                  onEdit={setEditAccount}
                  onRetire={setRetireAccount}
                  onDelete={setDeleteAccount}
                  onSync={handleSync}
                />
              ))}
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
                  {retiredAccounts.map((account) => (
                    <RetiredAccountCard key={account.id} account={account} onRestore={handleRestore} onDelete={setDeleteAccount} />
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
