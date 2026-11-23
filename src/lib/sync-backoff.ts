/**
 * Back-off for the automatic bank sync. A connection that keeps failing (bank
 * down, rate limited, bad token) should not be retried on every poll, so each
 * consecutive failure doubles the wait: 5, 10, 20, 40, then 60 minutes.
 *
 * In memory, like the per-account sync lock: it resets when the server
 * restarts, which only costs one extra attempt. Manual syncs ignore it.
 */

const BASE_MS = 5 * 60 * 1000;
const MAX_MS = 60 * 60 * 1000;

interface Entry {
  failures: number;
  retryAt: number;
}
const entries = new Map<number, Entry>();

export function backoffDelayMs(failures: number): number {
  return Math.min(BASE_MS * 2 ** Math.max(0, failures - 1), MAX_MS);
}

/** True while the account is waiting out a back-off period. */
export function isBackedOff(accountId: number, now: number = Date.now()): boolean {
  const e = entries.get(accountId);
  return !!e && now < e.retryAt;
}

export function recordSyncFailure(accountId: number, now: number = Date.now()): void {
  const failures = (entries.get(accountId)?.failures ?? 0) + 1;
  entries.set(accountId, { failures, retryAt: now + backoffDelayMs(failures) });
}

export function recordSyncSuccess(accountId: number): void {
  entries.delete(accountId);
}

/** Test helper. */
export function resetSyncBackoff(): void {
  entries.clear();
}
