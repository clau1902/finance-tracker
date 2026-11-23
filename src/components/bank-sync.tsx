"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { ConnectBankButton } from "@/components/connect-bank-button";

/** How often the open app asks the server to refresh stale bank accounts. */
const CHECK_EVERY_MS = 15 * 60 * 1000;

interface SyncResponse {
  imported: number;
  needsReconnect: { id: number; name: string }[];
}

/**
 * Keeps bank data fresh while the app is open: refreshes stale bank accounts
 * on load and every 15 minutes (only while the tab is visible), and shows a
 * banner when a bank connection has expired and the user must reconnect.
 * The server decides which accounts are actually stale, so extra calls are cheap.
 */
export function BankSync() {
  const [needsReconnect, setNeedsReconnect] = useState<SyncResponse["needsReconnect"]>([]);
  const lastRun = useRef(0);
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    lastRun.current = Date.now();
    try {
      const res = await fetch("/api/truelayer/sync-stale", { method: "POST" });
      if (!res.ok) return;
      const data: SyncResponse = await res.json();
      setNeedsReconnect(data.needsReconnect ?? []);
      if (data.imported > 0) {
        window.dispatchEvent(new Event("finance:transactions-changed"));
        toast.success(
          `${data.imported} new ${data.imported === 1 ? "transaction" : "transactions"} from your bank`
        );
      }
    } catch {
      // Offline or server restarting: try again at the next check.
    } finally {
      running.current = false;
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(run, 0);
    const id = setInterval(() => {
      if (!document.hidden) run();
    }, CHECK_EVERY_MS);
    const onVisible = () => {
      if (!document.hidden && Date.now() - lastRun.current > CHECK_EVERY_MS) run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [run]);

  if (needsReconnect.length === 0) return null;

  const names = needsReconnect.map((a) => a.name).join(", ");
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm"
    >
      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
      <span className="flex-1 min-w-[12rem]">
        Your bank connection has expired, so <strong>{names}</strong> can&apos;t update until you
        reconnect.
      </span>
      <ConnectBankButton size="sm" variant="outline">
        Reconnect bank
      </ConnectBankButton>
    </div>
  );
}
