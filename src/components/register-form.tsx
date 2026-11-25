"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CURRENCIES } from "@/lib/currencies";
import { ResendVerification } from "@/components/resend-verification";
import Link from "next/link";

export function RegisterForm() {
  const router = useRouter();
  const [form, setForm] = useState({ name: "", email: "", password: "", currency: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [confirmEmailSentTo, setConfirmEmailSentTo] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.password.length < 12) {
      setError("Password must be at least 12 characters.");
      return;
    }
    if (!/[A-Za-z]/.test(form.password) || !/[0-9]/.test(form.password)) {
      setError("Password must contain at least one letter and one number.");
      return;
    }
    if (!form.currency) {
      setError("Choose your currency.");
      return;
    }
    setLoading(true);
    setError("");

    const res = await fetch("/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });

    if (!res.ok) {
      const data = await res.json();
      setError(data.error ?? "Registration failed.");
      setLoading(false);
      return;
    }

    // Where confirmation is required there is nothing to sign in to yet: ask them to check their email.
    const created = await res.json().catch(() => ({}));
    if (created.verificationRequired) {
      setConfirmEmailSentTo(form.email.trim().toLowerCase());
      setLoading(false);
      return;
    }

    // Auto sign-in after registration
    await signIn("credentials", {
      email: form.email,
      password: form.password,
      redirect: false,
    });

    router.push("/dashboard");
    router.refresh();
  };

  if (confirmEmailSentTo) {
    return (
      <div className="space-y-4" data-testid="check-your-email">
        <p className="text-sm">
          We sent a confirmation link to <strong>{confirmEmailSentTo}</strong>. Click it to activate your account,
          then sign in.
        </p>
        <ResendVerification email={confirmEmailSentTo} />
        <Link href="/auth/signin" className="text-sm text-primary font-medium hover:underline block">
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="name">Full Name</Label>
        <Input
          id="name"
          type="text"
          autoComplete="name"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder="Jane Smith"
          required
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          placeholder="you@example.com"
          required
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          type="password"
          autoComplete="new-password"
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
          placeholder="At least 12 characters, include a number"
          required
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="currency">Your currency</Label>
        <Select value={form.currency} onValueChange={(v) => {
            setForm({ ...form, currency: v });
            setError("");
          }}
        >
          <SelectTrigger id="currency" className="w-full">
            {/* Only the code once chosen; the list shows code and name. */}
            <SelectValue placeholder="Choose your currency">{form.currency || undefined}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {CURRENCIES.map((c) => (
              <SelectItem key={c.code} value={c.code}>
                {c.code} · {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">Your budgets are set in this currency. You can change it later.</p>
      </div>
      {error && <p className="text-sm text-rose-500">{error}</p>}
      <Button type="submit" className="w-full" disabled={loading}>
        {loading ? "Creating account..." : "Create account"}
      </Button>
    </form>
  );
}
