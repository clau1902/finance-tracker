import { describe, it, expect, vi } from "vitest";
import {
  buildAuthUrl,
  mapAccountType,
  TRUELAYER_AUTH_URL,
} from "@/lib/truelayer";

describe("buildAuthUrl", () => {
  it("includes the client_id", () => {
    const url = buildAuthUrl("sandbox-financetrack-5e0687", "http://localhost:3000/api/truelayer/callback");
    expect(url).toContain("client_id=sandbox-financetrack-5e0687");
  });

  it("includes required scopes", () => {
    const url = buildAuthUrl("test-id", "http://localhost/callback");
    expect(url).toContain("accounts");
    expect(url).toContain("balance");
    expect(url).toContain("transactions");
  });

  it("includes the redirect_uri", () => {
    const callback = "http://localhost:3000/api/truelayer/callback";
    const url = buildAuthUrl("test-id", callback);
    expect(url).toContain(encodeURIComponent(callback));
  });

  it("requests offline_access so the connection lasts longer than an hour", () => {
    const url = buildAuthUrl("test-id", "http://localhost/callback");
    expect(decodeURIComponent(url)).toContain("offline_access");
  });

  it("includes the sandbox mock provider", () => {
    const url = buildAuthUrl("test-id", "http://localhost/callback");
    expect(url).toContain("providers=mock");
  });

  it("points to the sandbox auth domain", () => {
    const url = buildAuthUrl("test-id", "http://localhost/callback");
    expect(url).toContain(TRUELAYER_AUTH_URL);
  });
});

describe("mapAccountType", () => {
  it.each([
    ["TRANSACTION", "checking"],
    ["SAVINGS", "savings"],
    ["CREDIT", "credit"],
    ["BUSINESS_TRANSACTION", "checking"],
    ["BUSINESS_SAVINGS", "savings"],
    ["UNKNOWN", "checking"],   // fallback
    ["transaction", "checking"], // case-insensitive
  ])("maps %s → %s", (input, expected) => {
    expect(mapAccountType(input)).toBe(expected);
  });
});

describe("exchangeCode", () => {
  it("sends correct form body to token endpoint", async () => {
    const fetched: { url: string; body: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        fetched.push({ url: url as string, body: init?.body?.toString() ?? "" });
        return new Response(
          JSON.stringify({ access_token: "tok_abc", refresh_token: "ref_abc", expires_in: 3600 }),
          { status: 200 }
        );
      })
    );

    const { exchangeCode } = await import("@/lib/truelayer");
    const token = await exchangeCode("mycode", "client-id", "client-secret", "http://localhost/cb");

    expect(token.accessToken).toBe("tok_abc");
    expect(token.refreshToken).toBe("ref_abc");
    expect(token.expiresAt.getTime()).toBeGreaterThan(Date.now() + 3_500_000);
    expect(fetched[0].url).toContain("/connect/token");
    expect(fetched[0].body).toContain("code=mycode");
    expect(fetched[0].body).toContain("client_id=client-id");
    expect(fetched[0].body).toContain("grant_type=authorization_code");
  });

  it("throws on non-200 response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Bad Request", { status: 400 }))
    );

    const { exchangeCode } = await import("@/lib/truelayer");
    await expect(
      exchangeCode("bad-code", "id", "secret", "http://localhost/cb")
    ).rejects.toThrow("token exchange failed");
  });
});

describe("getAccounts", () => {
  it("returns results array", async () => {
    const mockAccounts = [{ account_id: "acc1", display_name: "Current", account_type: "TRANSACTION" }];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ results: mockAccounts }), { status: 200 }))
    );

    const { getAccounts } = await import("@/lib/truelayer");
    const result = await getAccounts("access-token");
    expect(result).toEqual(mockAccounts);
  });

  it("passes Bearer token in Authorization header", async () => {
    const calls: RequestInit[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        calls.push(init ?? {});
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      })
    );

    const { getAccounts } = await import("@/lib/truelayer");
    await getAccounts("my-access-token");
    expect((calls[0].headers as Record<string, string>)?.Authorization).toBe("Bearer my-access-token");
  });
});

describe("refreshAccessToken", () => {
  const stub = (status: number, body: unknown) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

  it("redeems the refresh token and returns the new tokens", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        calls.push(init?.body?.toString() ?? "");
        return new Response(JSON.stringify({ access_token: "new", refresh_token: "newref", expires_in: 1800 }), { status: 200 });
      })
    );
    const { refreshAccessToken } = await import("@/lib/truelayer");
    const t = await refreshAccessToken("oldref", "id", "secret");

    expect(t).toMatchObject({ accessToken: "new", refreshToken: "newref" });
    expect(calls[0]).toContain("grant_type=refresh_token");
    expect(calls[0]).toContain("refresh_token=oldref");
  });

  it("throws BankAuthError on invalid_grant (connection expired or revoked)", async () => {
    stub(400, { error: "invalid_grant" });
    const { refreshAccessToken, BankAuthError } = await import("@/lib/truelayer");
    await expect(refreshAccessToken("r", "id", "s")).rejects.toBeInstanceOf(BankAuthError);
  });

  it("throws a plain error (not BankAuthError) for transient failures", async () => {
    stub(503, {});
    const { refreshAccessToken, BankAuthError } = await import("@/lib/truelayer");
    const err = await refreshAccessToken("r", "id", "s").catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(BankAuthError);
  });
});

describe("data calls distinguish auth failures from other failures", () => {
  it.each([401, 403])("HTTP %i throws BankAuthError", async (status) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status })));
    const { getBalance, getTransactions, BankAuthError } = await import("@/lib/truelayer");
    await expect(getBalance("t", "a")).rejects.toBeInstanceOf(BankAuthError);
    await expect(getTransactions("t", "a")).rejects.toBeInstanceOf(BankAuthError);
  });

  it("HTTP 500 throws a plain error, so a failed request is never read as 'no transactions'", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    const { getTransactions, BankAuthError } = await import("@/lib/truelayer");
    const err = await getTransactions("t", "a").catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(BankAuthError);
  });

  it("returns an empty list when the bank has none", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: [] }), { status: 200 })));
    const { getTransactions, getBalance } = await import("@/lib/truelayer");
    expect(await getTransactions("t", "a")).toEqual([]);
    expect(await getBalance("t", "a")).toBeNull();
  });
});
