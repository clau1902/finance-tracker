"use client";

import Link from "next/link";
import { Check, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { describeProposal, proposalPage, type Outcome } from "@/lib/apply-proposal";
import type { Proposal } from "@/lib/chat-proposals";

export type Decision =
  | { state: "working" }
  | { state: "dismissed" }
  | { state: "done"; outcomes: Outcome[] };

/**
 * What the assistant suggests, shown plainly with a Confirm button. Nothing has
 * changed until Confirm is pressed.
 */
export function ProposalCard({
  proposals,
  decision,
  onConfirm,
  onDismiss,
}: {
  proposals: Proposal[];
  decision?: Decision;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  const done = decision?.state === "done" ? decision.outcomes : null;
  return (
    <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm space-y-2" data-testid="ai-proposal">
      <p className="text-xs font-medium text-muted-foreground">
        {done ? "Result" : decision?.state === "dismissed" ? "Dismissed. Nothing was changed." : "Suggested changes. Nothing changes until you confirm."}
      </p>
      <ul className="space-y-1.5">
        {proposals.map((p, i) => {
          const outcome = done?.[i];
          return (
            <li key={i} className="flex gap-2">
              {outcome ? (
                outcome.ok ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <X className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              ) : (
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
              )}
              <span>
                {describeProposal(p)}
                {outcome && (
                  <>
                    {" "}
                    <span className={outcome.ok ? "text-emerald-700" : "text-destructive"} role={outcome.ok ? undefined : "alert"}>
                      {outcome.message}
                    </span>{" "}
                    {outcome.ok && (
                      <Link href={proposalPage(p).href} className="underline">
                        View {proposalPage(p).label}
                      </Link>
                    )}
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {!decision && (
        <div className="flex gap-2 pt-1">
          <Button size="sm" onClick={onConfirm}>
            Confirm
          </Button>
          <Button size="sm" variant="outline" onClick={onDismiss}>
            Not now
          </Button>
        </div>
      )}
      {decision?.state === "working" && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> Applying…
        </p>
      )}
    </div>
  );
}
