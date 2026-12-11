"use client";

import { useState } from "react";
import { signOut } from "next-auth/react";
import { Bot, Download, Trash2 } from "lucide-react";
import { useAiAssistant } from "@/hooks/useAiAssistant";
import { toast } from "sonner";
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

function AiAssistantSetting() {
  const ai = useAiAssistant();
  const [busy, setBusy] = useState(false);

  // Nothing to choose where the assistant is not set up.
  if (ai.state === "loading" || ai.state === "unavailable") return null;
  const on = ai.state === "on";

  const toggle = async () => {
    setBusy(true);
    const problem = await ai.setEnabled(!on);
    setBusy(false);
    if (problem) toast.error(problem);
    else toast.success(on ? "The assistant is turned off" : "The assistant is turned on");
  };

  return (
    <Card className="border-border/60 shadow-sm">
      <CardContent className="p-5 space-y-3">
        <div>
          <h2 className="font-semibold">AI assistant</h2>
          <p className="text-sm text-muted-foreground mt-1">
            The assistant answers questions about your money and suggests where you could spend less. To answer, your
            questions and the figures needed (merchant names, amounts, categories, balances, budgets and goals) are
            sent to Anthropic, an AI company. Transfer descriptions can include names of people you pay or who pay you. Lookups exclude your sign-in details, but what you type in chat is sent to Anthropic.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Button variant={on ? "outline" : "default"} className="gap-2" onClick={toggle} disabled={busy}>
            <Bot className="w-4 h-4" />
            {on ? "Turn off" : "Turn on"}
          </Button>
          <span className="text-sm text-muted-foreground" data-testid="ai-status">
            {on ? "On" : "Off"}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function DownloadData() {
  const [busy, setBusy] = useState(false);

  const download = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/user/export");
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? "Could not download your data");
        return;
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "financetrack-data.json";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success("Your data was downloaded");
    } catch {
      toast.error("Could not download your data");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="border-border/60 shadow-sm">
      <CardContent className="p-5 space-y-3">
        <div>
          <h2 className="font-semibold">Download my data</h2>
          <p className="text-sm text-muted-foreground mt-1">
            One file with everything this app holds about you: your accounts, transactions, budgets, categories and
            savings goals. It does not include your password or bank access tokens.
          </p>
        </div>
        <Button variant="outline" className="gap-2" onClick={download} disabled={busy}>
          <Download className="w-4 h-4" />
          {busy ? "Preparing..." : "Download my data"}
        </Button>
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
      <AiAssistantSetting />
      <DownloadData />
      <DeleteAccount />
    </div>
  );
}
