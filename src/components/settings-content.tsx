"use client";

import { useState } from "react";
import { signOut } from "next-auth/react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface Deleted {
  bankConnectionsNotCancelled: number;
}

function DeleteAccount() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleted, setDeleted] = useState<Deleted | null>(null);

  const close = (next: boolean) => {
    // Once deleted, the only way out is to leave the app.
    if (!next && deleted) {
      void signOut({ callbackUrl: "/" });
      return;
    }
    setOpen(next);
    if (!next) {
      setPassword("");
      setError("");
    }
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/user", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setDeleted({ bankConnectionsNotCancelled: data.bankConnectionsNotCancelled ?? 0 });
      else setError(data.error ?? "Could not delete your account. Please try again.");
    } catch {
      setError("Could not delete your account. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="border-rose-200 dark:border-rose-900/50 shadow-sm">
      <CardContent className="p-5 space-y-3">
        <div>
          <h2 className="font-semibold">Delete my account</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Permanently removes your account and everything in it: accounts, transactions, budgets, categories and
            savings goals. Connected banks are disconnected. This cannot be undone.
          </p>
        </div>
        <Button variant="destructive" className="gap-2" onClick={() => setOpen(true)}>
          <Trash2 className="w-4 h-4" />
          Delete my account
        </Button>

        <Dialog open={open} onOpenChange={close}>
          <DialogContent className="sm:max-w-sm">
            {deleted ? (
              <>
                <DialogHeader>
                  <DialogTitle>Your account has been deleted</DialogTitle>
                  <DialogDescription>Everything you entered has been removed.</DialogDescription>
                </DialogHeader>
                {deleted.bankConnectionsNotCancelled > 0 && (
                  <p className="text-sm text-amber-700 dark:text-amber-500" data-testid="bank-not-cancelled">
                    We could not cancel {deleted.bankConnectionsNotCancelled === 1 ? "a bank connection" : `${deleted.bankConnectionsNotCancelled} bank connections`} at
                    TrueLayer. {deleted.bankConnectionsNotCancelled === 1 ? "It" : "They"} will expire on {deleted.bankConnectionsNotCancelled === 1 ? "its" : "their"} own, and you
                    can also remove the access in your bank&apos;s app.
                  </p>
                )}
                <Button onClick={() => close(false)}>Done</Button>
              </>
            ) : (
              <>
                <DialogHeader>
                  <DialogTitle>Delete your account?</DialogTitle>
                  <DialogDescription>
                    This permanently deletes all your data. Enter your password to confirm.
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={confirm} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="delete-password">Password</Label>
                    <Input
                      id="delete-password"
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                    {error && (
                      <p className="text-sm text-rose-500" role="alert">
                        {error}
                      </p>
                    )}
                  </div>
                  <div className="flex gap-2 justify-end">
                    <Button type="button" variant="outline" onClick={() => close(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" variant="destructive" disabled={busy || !password}>
                      {busy ? "Deleting..." : "Delete everything"}
                    </Button>
                  </div>
                </form>
              </>
            )}
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}

export function SettingsContent() {
  return (
    <div className="p-6 space-y-5 max-w-2xl">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-sm text-muted-foreground mt-1">Your data and your account.</p>
      </div>
      <DeleteAccount />
    </div>
  );
}
