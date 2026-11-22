/**
 * How long we keep a bank credential, independent of how long the bank would
 * honour it (TrueLayer consent can last ~90 days). Shorter limits shrink what a
 * leaked database copy is worth. When a limit is hit the stored tokens are
 * deleted and the user reconnects their bank (which restarts the clock).
 */
export const MAX_CONNECTION_AGE_DAYS = 30;
/** No successful sync for this long: the app is evidently unused, so drop the credential. */
export const MAX_IDLE_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export type CredentialExpiry = "age" | "idle" | null;

/**
 * Whether a stored refresh token has outlived our limits.
 * A missing connectedAt (a row from before we tracked it) counts as expired:
 * we can't prove its age, so we err on the side of asking for a reconnect.
 */
export function credentialExpiry(
  account: { connectedAt: Date | null; lastSyncedAt: Date | null },
  now: Date = new Date()
): CredentialExpiry {
  if (!account.connectedAt) return "age";
  if (now.getTime() - account.connectedAt.getTime() > MAX_CONNECTION_AGE_DAYS * DAY_MS) return "age";
  const lastActive = account.lastSyncedAt ?? account.connectedAt;
  if (now.getTime() - lastActive.getTime() > MAX_IDLE_DAYS * DAY_MS) return "idle";
  return null;
}
