const IS_SANDBOX = process.env.TRUELAYER_SANDBOX !== "false";

export const TRUELAYER_AUTH_URL = IS_SANDBOX
  ? "https://auth.truelayer-sandbox.com"
  : "https://auth.truelayer.com";

export const TRUELAYER_API_URL = IS_SANDBOX
  ? "https://api.truelayer-sandbox.com"
  : "https://api.truelayer.com";

export interface TrueLayerAccount {
  account_id: string;
  account_type: string;
  display_name: string;
  currency: string;
  provider: { display_name: string; provider_id: string };
}

export interface TrueLayerBalance {
  currency: string;
  available: number;
  current: number;
}

export interface TrueLayerTransaction {
  transaction_id: string;
  timestamp: string;
  description: string;
  amount: number;
  currency: string;
  transaction_type: "DEBIT" | "CREDIT";
  merchant_name?: string;
  /** Bank-supplied category labels, e.g. ["Entertainment", "Cinema"]. Not every provider sends them. */
  transaction_classification?: string[];
  transaction_category?: string;
}

const TYPE_MAP: Record<string, "checking" | "savings" | "credit" | "investment"> = {
  TRANSACTION: "checking",
  SAVINGS: "savings",
  CREDIT: "credit",
  BUSINESS_TRANSACTION: "checking",
  BUSINESS_SAVINGS: "savings",
};

const COLOR_MAP: Record<string, string> = {
  checking: "#0d9488",
  savings: "#0891b2",
  credit: "#dc2626",
  investment: "#059669",
};

export function mapAccountType(
  tlType: string
): "checking" | "savings" | "credit" | "investment" {
  return TYPE_MAP[tlType?.toUpperCase()] ?? "checking";
}

export function colorForType(type: "checking" | "savings" | "credit" | "investment"): string {
  return COLOR_MAP[type];
}

/** Build the TrueLayer authorization URL to redirect the user to. */
export function buildAuthUrl(clientId: string, redirectUri: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    // offline_access => TrueLayer also returns a refresh token; without it the
    // connection only works for the 1 hour the access token lives.
    scope: "accounts balance transactions offline_access",
    redirect_uri: redirectUri,
    ...(process.env.TRUELAYER_SANDBOX !== "false" && { providers: "mock" }),
  });
  return `${TRUELAYER_AUTH_URL}/?${params.toString()}`;
}

/** The bank rejected our credentials (expired/revoked consent or token). The user must reconnect. */
export class BankAuthError extends Error {
  constructor(message = "Bank authorization failed") {
    super(message);
    this.name = "BankAuthError";
  }
}

export interface TokenSet {
  accessToken: string;
  /** Null when the connection was made without offline_access. */
  refreshToken: string | null;
  expiresAt: Date;
}

function toTokenSet(json: { access_token: string; refresh_token?: string; expires_in?: number }): TokenSet {
  const expiresIn = Number(json.expires_in);
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? null,
    expiresAt: new Date(Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000),
  };
}

/** Exchange an authorization code for tokens. */
export async function exchangeCode(
  code: string,
  clientId: string,
  clientSecret: string,
  redirectUri: string
): Promise<TokenSet> {
  const res = await fetch(`${TRUELAYER_AUTH_URL}/connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`TrueLayer token exchange failed: ${text}`);
  }
  return toTokenSet(await res.json());
}

/**
 * Get a fresh access token from a refresh token. Throws BankAuthError when the
 * bank connection itself is no longer valid (invalid_grant), and a plain Error
 * for anything transient (network, 5xx) so callers don't force a reconnect.
 */
export async function refreshAccessToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string
): Promise<TokenSet> {
  const res = await fetch(`${TRUELAYER_AUTH_URL}/connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    if (res.status === 400 && body?.error === "invalid_grant") {
      throw new BankAuthError("Bank connection expired");
    }
    throw new Error(`TrueLayer token refresh failed: ${res.status}`);
  }
  return toTokenSet(await res.json());
}

/**
 * Asks TrueLayer to delete the stored credential for a bank connection, which
 * ends our access to the user's bank data. Throws if TrueLayer refuses or does
 * not answer in time.
 */
export async function deleteCredential(accessToken: string): Promise<void> {
  const res = await fetch(`${TRUELAYER_AUTH_URL}/api/delete`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`TrueLayer credential deletion failed: ${res.status}`);
}

async function dataGet<T>(accessToken: string, path: string): Promise<T> {
  const res = await fetch(`${TRUELAYER_API_URL}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401 || res.status === 403) throw new BankAuthError();
  if (!res.ok) throw new Error(`TrueLayer ${path} failed: ${res.status}`);
  return res.json() as Promise<T>;
}

/** Fetch the user's accounts using an access token. */
export async function getAccounts(accessToken: string): Promise<TrueLayerAccount[]> {
  const json = await dataGet<{ results?: TrueLayerAccount[] }>(accessToken, "/data/v1/accounts");
  return json.results ?? [];
}

/**
 * Fetch transactions for a single account (defaults to last 90 days).
 * Throws on failure: an empty list must mean "no transactions", never "the request failed".
 */
export async function getTransactions(
  accessToken: string,
  accountId: string
): Promise<TrueLayerTransaction[]> {
  const from = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
    .toISOString()
    .split("T")[0];
  const json = await dataGet<{ results?: TrueLayerTransaction[] }>(
    accessToken,
    `/data/v1/accounts/${accountId}/transactions?from=${from}`
  );
  return json.results ?? [];
}

/** Fetch the balance for a single account (null if the bank returned none). Throws on failure. */
export async function getBalance(
  accessToken: string,
  accountId: string
): Promise<TrueLayerBalance | null> {
  const json = await dataGet<{ results?: TrueLayerBalance[] }>(
    accessToken,
    `/data/v1/accounts/${accountId}/balance`
  );
  return json.results?.[0] ?? null;
}
