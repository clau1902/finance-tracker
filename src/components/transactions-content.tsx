"use client";

import { useEffect, useState, useCallback } from "react";
import { useAutoRefresh } from "@/hooks/use-auto-refresh";
import { useSearchParams } from "next/navigation";
import { FilterX, Download } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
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
import { AddTransactionDialog } from "@/components/add-transaction-dialog";
import { Button } from "@/components/ui/button";
import { SummaryBar, AccountBreakdown } from "@/components/transactions/transaction-summary";
import { TransactionFilters } from "@/components/transactions/transaction-filters";
import { TransactionRow } from "@/components/transactions/transaction-row";
import {
  buildCsv,
  groupByDate,
  summarizeTransactions,
  type Account,
  type Category,
  type Transaction,
} from "@/lib/transactions-view";

const PAGE_SIZE = 50;

function SkeletonRows() {
  return (
    <>
      {[...Array(6)].map((_, i) => (
        <div key={i} className="flex items-center gap-3 px-5 py-3.5">
          <Skeleton className="w-9 h-9 rounded-xl flex-shrink-0" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-28" />
          </div>
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </>
  );
}

export function TransactionsContent() {
  const searchParams = useSearchParams();
  const initialAccountId = searchParams.get("accountId") ?? "all";

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [accountFilter, setAccountFilter] = useState(initialAccountId);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [editTx, setEditTx] = useState<Transaction | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);

  const fetchTransactions = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (typeFilter !== "all") params.set("type", typeFilter);
      if (categoryFilter !== "all") params.set("categoryId", categoryFilter);
      if (accountFilter !== "all") params.set("accountId", accountFilter);
      if (fromDate) params.set("from", fromDate);
      if (toDate) params.set("to", toDate);
      if (debouncedSearch) params.set("search", debouncedSearch);

      const res = await fetch(`/api/transactions?${params}`);
      const data = await res.json();
      setTransactions(data);
      setHasMore(data.length === PAGE_SIZE);
    } finally {
      setLoading(false);
    }
  }, [typeFilter, categoryFilter, accountFilter, fromDate, toDate, debouncedSearch]);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(transactions.length) });
      if (typeFilter !== "all") params.set("type", typeFilter);
      if (categoryFilter !== "all") params.set("categoryId", categoryFilter);
      if (accountFilter !== "all") params.set("accountId", accountFilter);
      if (fromDate) params.set("from", fromDate);
      if (toDate) params.set("to", toDate);

      const res = await fetch(`/api/transactions?${params}`);
      const data = await res.json();
      setTransactions((prev) => [...prev, ...data]);
      setHasMore(data.length === PAGE_SIZE);
    } finally {
      setLoadingMore(false);
    }
  }, [transactions.length, typeFilter, categoryFilter, accountFilter, fromDate, toDate]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    fetchTransactions();
    fetch("/api/categories").then((r) => r.json()).then(setCategories);
    fetch("/api/accounts").then((r) => r.json()).then(setAccounts);
  }, [fetchTransactions]);

  useAutoRefresh(fetchTransactions, 30_000);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        setAddDialogOpen(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const handleDelete = async () => {
    if (deleteId === null) return;
    const res = await fetch(`/api/transactions/${deleteId}`, { method: "DELETE" });
    setDeleteId(null);
    if (res.ok) {
      toast.success("Transaction deleted");
      fetchTransactions();
    } else {
      toast.error("Failed to delete transaction");
    }
  };

  const handleEditClick = (tx: Transaction) => {
    setEditTx(tx);
    setEditOpen(true);
  };

  const handleCategoryChange = async (txId: number, categoryId: number | null) => {
    const res = await fetch(`/api/transactions/${txId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ categoryId }),
    });
    if (res.ok) {
      const { similarUpdated = 0 } = await res.json().catch(() => ({}));
      if (!categoryId) toast.success("Category removed");
      else if (similarUpdated > 0)
        toast.success(
          `Category updated, and ${similarUpdated} similar ${similarUpdated === 1 ? "transaction" : "transactions"} moved too. Future imports will use it.`
        );
      else toast.success("Category updated");
      fetchTransactions();
    } else {
      toast.error("Failed to update category");
    }
  };

  const exportCsv = () => {
    const blob = new Blob([buildCsv(transactions)], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `transactions-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const hasActiveFilters =
    search !== "" || typeFilter !== "all" || categoryFilter !== "all" || accountFilter !== "all" || fromDate !== "" || toDate !== "";

  const clearFilters = () => {
    setSearch("");
    setTypeFilter("all");
    setCategoryFilter("all");
    setAccountFilter("all");
    setFromDate("");
    setToDate("");
  };

  const totals = summarizeTransactions(transactions, accounts);
  const groups = groupByDate(transactions);

  return (
    <div className="p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Transactions</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {transactions.length} transaction{transactions.length !== 1 ? "s" : ""}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {transactions.length > 0 && (
            <Button variant="outline" size="sm" onClick={exportCsv} className="gap-1.5 flex-1 sm:flex-none justify-center">
              <Download className="w-3.5 h-3.5" />
              Export
            </Button>
          )}
          <AddTransactionDialog
            open={addDialogOpen}
            onOpenChange={setAddDialogOpen}
            onSuccess={fetchTransactions}
          />
        </div>
      </div>

      <SummaryBar totals={totals} />

      {accountFilter === "all" && totals.accountBreakdown.length > 1 && <AccountBreakdown rows={totals.accountBreakdown} />}

      <TransactionFilters
        values={{ search, typeFilter, categoryFilter, accountFilter, fromDate, toDate }}
        onChange={(patch) => {
          if (patch.search !== undefined) setSearch(patch.search);
          if (patch.typeFilter !== undefined) setTypeFilter(patch.typeFilter);
          if (patch.categoryFilter !== undefined) setCategoryFilter(patch.categoryFilter);
          if (patch.accountFilter !== undefined) setAccountFilter(patch.accountFilter);
          if (patch.fromDate !== undefined) setFromDate(patch.fromDate);
          if (patch.toDate !== undefined) setToDate(patch.toDate);
        }}
        categories={categories}
        accounts={accounts}
        hasActiveFilters={hasActiveFilters}
        onClear={clearFilters}
      />

      {/* Transaction list */}
      <Card className="border-border/60 shadow-sm">
        <CardContent className="p-0">
          {loading ? (
            <SkeletonRows />
          ) : transactions.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-center px-4">
              <p className="text-sm font-medium text-foreground">
                {hasActiveFilters ? "No transactions match your filters" : "No transactions yet"}
              </p>
              <p className="text-xs text-muted-foreground">
                {hasActiveFilters
                  ? "Try adjusting your search or filters"
                  : "Add your first transaction to get started"}
              </p>
              {hasActiveFilters ? (
                <Button variant="outline" size="sm" onClick={clearFilters} className="gap-1.5">
                  <FilterX className="w-3.5 h-3.5" />
                  Clear filters
                </Button>
              ) : (
                <Button size="sm" onClick={() => setAddDialogOpen(true)} className="gap-1.5">
                  Add transaction
                </Button>
              )}
            </div>
          ) : (
            <div>
              {groups.map((group) => (
                <div key={group.label}>
                  <div className="px-5 py-2 bg-secondary/40 border-b border-border/40 sticky top-0 z-10">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                      {group.label}
                    </span>
                  </div>
                  <div className="divide-y divide-border/70">
                    {group.items.map((tx) => (
                      <TransactionRow
                        key={tx.id}
                        tx={tx}
                        categories={categories}
                        onCategoryChange={handleCategoryChange}
                        onEdit={handleEditClick}
                        onDelete={setDeleteId}
                      />
                    ))}
                  </div>
                </div>
              ))}
              {hasMore && (
                <div className="flex justify-center py-4 border-t border-border/40">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={loadMore}
                    disabled={loadingMore}
                    className="gap-1.5"
                  >
                    {loadingMore ? "Loading…" : "Load more"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Delete confirmation */}
      <AlertDialog open={deleteId !== null} onOpenChange={(open) => !open && setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete transaction?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove the transaction and reverse its effect on the account balance.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-500 hover:bg-rose-600"
              onClick={handleDelete}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Edit dialog */}
      {editTx && (
        <AddTransactionDialog
          transaction={editTx}
          open={editOpen}
          onOpenChange={(open) => {
            setEditOpen(open);
            if (!open) setEditTx(null);
          }}
          onSuccess={fetchTransactions}
          trigger={<span className="hidden" />}
        />
      )}
    </div>
  );
}
