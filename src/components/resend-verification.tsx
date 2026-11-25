"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

/** "Send the link again" for someone whose email address is not confirmed yet. */
export function ResendVerification({ email }: { email: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  const resend = async () => {
    setState("sending");
    try {
      const res = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      setState(res.ok ? "sent" : "failed");
    } catch {
      setState("failed");
    }
  };

  if (state === "sent") {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        We sent a new link. Check your inbox (and your spam folder).
      </p>
    );
  }
  return (
    <div className="space-y-1.5">
      <Button type="button" variant="outline" size="sm" onClick={resend} disabled={state === "sending"}>
        {state === "sending" ? "Sending..." : "Send the link again"}
      </Button>
      {state === "failed" && (
        <p className="text-xs text-rose-500" role="alert">
          Could not send it. Please try again in a moment.
        </p>
      )}
    </div>
  );
}
