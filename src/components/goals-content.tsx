"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Pencil, Trash2, Target, CalendarClock, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCurrency, formatDate } from "@/lib/format";
import { currencySymbol } from "@/lib/currencies";
import type { GoalStatus } from "@/lib/goals";
import { useAskAssistant } from "@/hooks/useAskAssistant";
import { AskAssistantButton } from "@/components/ask-assistant-button";

interface Goal {
  id: number;
  name: string;
  accountId: number;
  accountName: string;
  currency: string;
  targetAmount: number;
  deadline: string | null;
  balance: number;
  saved: number;
  remaining: number;
  percent: number;
  status: GoalStatus;
  monthlyNeeded: number | null;
  daysLeft: number | null;
}

interface Account {
  id: number;
  name: string;
  type: string;
  balance: string;
  currency: string;
}

const EMPTY_FORM = { name: "", accountId: "", targetAmount: "", deadline: "", countExisting: false };

function localToday(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function StatusLine({ goal }: { goal: Goal }) {
  const money = (n: number) => formatCurrency(n, goal.currency);
  switch (goal.status) {
    case "done":
      return (
        <p className="text-xs text-emerald-600 flex items-center gap-1" data-testid="goal-status">
          <CheckCircle2 className="w-3.5 h-3.5" /> Goal reached
        </p>
      );
    case "on_track":
      return (
        <p className="text-xs text-emerald-600" data-testid="goal-status">
          On track · put aside about {money(goal.monthlyNeeded ?? 0)} a month
        </p>
      );
    case "behind":
      return (
        <p className="text-xs text-amber-600" data-testid="goal-status">
          Behind · about {money(goal.monthlyNeeded ?? 0)} a month to make it
        </p>
      );
    case "overdue":
      return (
        <p className="text-xs text-rose-500" data-testid="goal-status">
          The deadline has passed · {money(goal.remaining)} still to go
        </p>
      );
    default:
      return null;
  }
}

export function GoalsContent() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const assistant = useAskAssistant();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Goal | null>(null);
  const [editForm, setEditForm] = useState({ name: "", targetAmount: "", deadline: "" });
  const [deleting, setDeleting] = useState<Goal | null>(null);

  const load = useCallback(async () => {
    try {
      const [g, a] = await Promise.all([
        fetch("/api/goals").then((r) => (r.ok ? r.json() : { goals: [] })),
        fetch("/api/accounts").then((r) => (r.ok ? r.json() : [])),
      ]);
      setGoals(Array.isArray(g.goals) ? g.goals : []);
      setAccounts(Array.isArray(a) ? a : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const eligible = accounts.filter((a) => a.type !== "credit");
  const chosen = eligible.find((a) => String(a.id) === form.accountId);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.accountId) {
      toast.error("Choose the account that holds this goal");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/goals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          accountId: parseInt(form.accountId),
          targetAmount: parseFloat(form.targetAmount),
          deadline: form.deadline || null,
          countExisting: form.countExisting,
        }),
      });
      if (res.ok) {
        toast.success("Goal created");
        setCreateOpen(false);
        setForm(EMPTY_FORM);
        await load();
      } else {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? "Failed to create goal");
      }
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (g: Goal) => {
    setEditing(g);
    setEditForm({ name: g.name, targetAmount: String(g.targetAmount), deadline: g.deadline ?? "" });
  };

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    // Only send what changed, so an unchanged (maybe already passed) deadline is never re-checked.
    const changes: Record<string, unknown> = {};
    if (editForm.name !== editing.name) changes.name = editForm.name;
    if (parseFloat(editForm.targetAmount) !== editing.targetAmount) changes.targetAmount = parseFloat(editForm.targetAmount);
    if ((editForm.deadline || null) !== editing.deadline) changes.deadline = editForm.deadline || null;
    if (Object.keys(changes).length === 0) {
      setEditing(null);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/goals/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      if (res.ok) {
        toast.success("Goal updated");
        setEditing(null);
        await load();
      } else {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? "Failed to update goal");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    const res = await fetch(`/api/goals/${deleting.id}`, { method: "DELETE" });
    if (res.ok) {
      toast.success(`"${deleting.name}" deleted`);
      setDeleting(null);
      await load();
    } else {
      toast.error("Failed to delete goal");
    }
  };

  return (
    <div className="p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Savings goals</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Pick an account and a target. Progress is what the account grows by from now on.
          </p>
        </div>
        <Button className="gap-2" onClick={() => setCreateOpen(true)} disabled={eligible.length === 0}>
          <Plus className="w-4 h-4" />
          New goal
        </Button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[...Array(2)].map((_, i) => (
            <Card key={i} className="border-border/60">
              <CardContent className="p-5 space-y-3">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-2.5 w-full" />
                <Skeleton className="h-4 w-48" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : goals.length === 0 ? (
        <Card className="border-border/60 shadow-sm">
          <CardContent className="p-10 text-center space-y-2">
            <Target className="w-8 h-8 mx-auto text-muted-foreground" />
            <p className="font-medium">No savings goals yet</p>
            <p className="text-sm text-muted-foreground">
              {eligible.length === 0
                ? "Add a checking, savings or investment account first, then set a goal for it."
                : "Create one, for example a holiday or an emergency fund, and follow it here."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {goals.map((g) => (
            <Card key={g.id} className="border-border/60 shadow-sm" data-testid="goal-card">
              <CardContent className="p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium truncate">{g.name}</p>
                    <p className="text-xs text-muted-foreground truncate">{g.accountName}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      aria-label={`Edit ${g.name}`}
                      onClick={() => openEdit(g)}
                      className="w-7 h-7 flex items-center justify-center rounded hover:bg-secondary text-muted-foreground"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      aria-label={`Delete ${g.name}`}
                      onClick={() => setDeleting(g)}
                      className="w-7 h-7 flex items-center justify-center rounded hover:bg-secondary text-muted-foreground hover:text-rose-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div>
                  <p className="text-xl font-semibold tabular-nums">
                    {formatCurrency(g.saved, g.currency)}{" "}
                    <span className="text-sm font-normal text-muted-foreground">
                      of {formatCurrency(g.targetAmount, g.currency)}
                    </span>
                  </p>
                </div>
                <Progress
                  value={g.percent}
                  aria-label={`${g.name} progress`}
                  className={`h-2.5 ${g.status === "done" ? "[&>div]:bg-emerald-500" : g.status === "behind" || g.status === "overdue" ? "[&>div]:bg-amber-500" : "[&>div]:bg-primary"}`}
                />
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <p className="text-xs text-muted-foreground">
                    {g.percent}% · {formatCurrency(g.remaining, g.currency)} to go
                  </p>
                  {g.deadline && (
                    <p className="text-xs text-muted-foreground flex items-center gap-1">
                      <CalendarClock className="w-3 h-3" />
                      by {formatDate(`${g.deadline}T00:00:00`)}
                    </p>
                  )}
                </div>
                <StatusLine goal={g} />
                {(g.status === "behind" || g.status === "overdue") && (
                  <AskAssistantButton
                    assistant={assistant}
                    question={`My savings goal "${g.name}" is ${g.status === "overdue" ? "past its deadline" : "behind"}. How can I get back on track?`}
                  >
                    How do I get back on track?
                  </AskAssistantButton>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* New goal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>New savings goal</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <Label htmlFor="goal-name">Name</Label>
              <Input
                id="goal-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Summer holiday"
                maxLength={100}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="goal-account">Account that holds it</Label>
              <Select value={form.accountId} onValueChange={(v) => setForm({ ...form, accountId: v })}>
                <SelectTrigger id="goal-account">
                  <SelectValue placeholder="Choose an account" />
                </SelectTrigger>
                <SelectContent>
                  {eligible.map((a) => (
                    <SelectItem key={a.id} value={String(a.id)}>
                      {a.name} ({a.currency})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="goal-target">
                Target ({currencySymbol(chosen?.currency ?? "USD")})
              </Label>
              <Input
                id="goal-target"
                type="number"
                step="0.01"
                min="0.01"
                value={form.targetAmount}
                onChange={(e) => setForm({ ...form, targetAmount: e.target.value })}
                placeholder="0.00"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="goal-deadline">Reach it by (optional)</Label>
              <Input
                id="goal-deadline"
                type="date"
                min={localToday()}
                value={form.deadline}
                onChange={(e) => setForm({ ...form, deadline: e.target.value })}
              />
            </div>
            {chosen && (
              <label className="flex items-start gap-2 text-xs text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={form.countExisting}
                  onChange={(e) => setForm({ ...form, countExisting: e.target.checked })}
                />
                <span>
                  Count the {formatCurrency(Number(chosen.balance), chosen.currency)} already in this account.
                  Otherwise only money added from now on counts.
                </span>
              </label>
            )}
            <Button type="submit" className="w-full" disabled={saving}>
              {saving ? "Saving..." : "Create goal"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit goal */}
      <Dialog open={!!editing} onOpenChange={(open) => { if (!open) setEditing(null); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Edit goal</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleEdit} className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-goal-name">Name</Label>
              <Input
                id="edit-goal-name"
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                maxLength={100}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-goal-target">
                Target ({currencySymbol(editing?.currency ?? "USD")})
              </Label>
              <Input
                id="edit-goal-target"
                type="number"
                step="0.01"
                min="0.01"
                value={editForm.targetAmount}
                onChange={(e) => setEditForm({ ...editForm, targetAmount: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-goal-deadline">Reach it by (optional)</Label>
              <Input
                id="edit-goal-deadline"
                type="date"
                value={editForm.deadline}
                onChange={(e) => setEditForm({ ...editForm, deadline: e.target.value })}
              />
            </div>
            <Button type="submit" className="w-full" disabled={saving}>
              {saving ? "Saving..." : "Save changes"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog open={!!deleting} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &ldquo;{deleting?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              The goal is removed. Your account and its money are not affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
