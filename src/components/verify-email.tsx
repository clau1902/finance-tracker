"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

type State = "checking" | "done" | "failed";

/** Opened from the link in the confirmation email: confirms the address as soon as it loads. */
export function VerifyEmail({ token }: { token: string }) {
  const [state, setState] = useState<State>(token ? "checking" : "failed");
  const started = useRef(false);

  useEffect(() => {
    // A link can only be used once: do not send it twice (React runs effects twice in development).
    if (!token || started.current) return;
    started.current = true;
    fetch("/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then((res) => setState(res.ok ? "done" : "failed"))
      .catch(() => setState("failed"));
  }, [token]);

  if (state === "checking") {
    return <p className="text-sm text-muted-foreground">Confirming your email address...</p>;
  }
  if (state === "done") {
    return (
      <div className="space-y-3" data-testid="verify-done">
        <p className="text-sm">Your email address is confirmed. You can sign in now.</p>
        <Link href="/auth/signin" className="text-sm text-primary font-medium hover:underline block">
          Go to sign in
        </Link>
      </div>
    );
  }
  return (
    <div className="space-y-3" data-testid="verify-failed">
      <p className="text-sm text-rose-500">This link is invalid or has expired.</p>
      <p className="text-sm text-muted-foreground">
        Sign in with your email and password and we will offer to send you a new one.
      </p>
      <Link href="/auth/signin" className="text-sm text-primary font-medium hover:underline block">
        Go to sign in
      </Link>
    </div>
  );
}
