"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CURRENCIES, currencySymbol } from "@/lib/currencies";
import { accountColors, type Account } from "@/lib/accounts-view";

function AccountTypeSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Select value={value} onValueChange={onChange}>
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
  );
}

/** The "Add Manually" button and its form. */
export function NewAccountDialog({ mainCurrency, onAdded }: { mainCurrency: string | null; onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  // currency "" = use the main currency
  const [form, setForm] = useState({ name: "", type: "checking", balance: "", currency: "" });
  const formCurrency = form.currency || mainCurrency || "USD";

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
        setOpen(false);
        setForm({ name: "", type: "checking", balance: "", currency: "" });
        toast.success("Account added");
        onAdded();
      } else {
        const data = await res.json();
        toast.error(data.error ?? "Failed to add account");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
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
            <AccountTypeSelect value={form.type} onChange={(v) => setForm({ ...form, type: v })} />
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
  );
}

function EditAccountForm({ account, onClose, onSaved }: { account: Account; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: account.name, type: account.type as string });
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`/api/accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          type: form.type,
          color: accountColors[form.type] ?? account.color,
        }),
      });
      if (res.ok) {
        onClose();
        toast.success("Account updated");
        onSaved();
      } else {
        const data = await res.json();
        toast.error(data.error ?? "Failed to update account");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-4 mt-2">
      <div className="space-y-1.5">
        <Label>Account Name</Label>
        <Input
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          required
        />
      </div>
      <div className="space-y-1.5">
        <Label>Account Type</Label>
        <AccountTypeSelect value={form.type} onChange={(v) => setForm({ ...form, type: v })} />
      </div>
      <Button type="submit" className="w-full" disabled={saving}>
        {saving ? "Saving..." : "Save Changes"}
      </Button>
    </form>
  );
}

/** Rename an account or change its type. Closed while `account` is null. */
export function EditAccountDialog({ account, onClose, onSaved }: { account: Account | null; onClose: () => void; onSaved: () => void }) {
  return (
    <Dialog open={!!account} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Edit Account</DialogTitle>
        </DialogHeader>
        {account && <EditAccountForm key={account.id} account={account} onClose={onClose} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  );
}

export function DeleteAccountDialog({ account, onClose, onDeleted }: { account: Account | null; onClose: () => void; onDeleted: () => void }) {
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    if (!account) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/accounts/${account.id}`, { method: "DELETE" });
      if (res.ok) {
        toast.success(`"${account.name}" deleted`);
        onClose();
        onDeleted();
      } else {
        const data = await res.json();
        toast.error(data.error ?? "Failed to delete account");
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AlertDialog open={!!account} onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete &ldquo;{account?.name}&rdquo;?</AlertDialogTitle>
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
  );
}

export function RetireAccountDialog({ account, onClose, onRetired }: { account: Account | null; onClose: () => void; onRetired: () => void }) {
  const [retiring, setRetiring] = useState(false);

  const handleRetire = async () => {
    if (!account) return;
    setRetiring(true);
    try {
      const res = await fetch(`/api/accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ retired: true }),
      });
      if (res.ok) {
        toast.success(`"${account.name}" retired`);
        onClose();
        onRetired();
      } else {
        const data = await res.json();
        toast.error(data.error ?? "Failed to retire account");
      }
    } finally {
      setRetiring(false);
    }
  };

  return (
    <AlertDialog open={!!account} onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Retire &ldquo;{account?.name}&rdquo;?</AlertDialogTitle>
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
  );
}
