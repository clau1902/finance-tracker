// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { currencySymbol, isSupportedCurrency } from "@/lib/currencies";

const h = vi.hoisted(() => ({ inserted: null as Record<string, unknown> | null }));

vi.mock("@/lib/api", () => ({
  requireAuth: async () => ({ session: {}, userId: 1, error: null }),
  applyRateLimit: () => null,
  validateOrigin: () => true,
}));
vi.mock("@/lib/user-currency", () => ({ getUserCurrency: async () => "EUR" }));
vi.mock("@/lib/db", () => ({
  db: {
    insert: () => ({
      values: (v: Record<string, unknown>) => {
        h.inserted = v;
        return { returning: async () => [{ id: 1, ...v }] };
      },
    }),
  },
}));

import { POST } from "@/app/api/accounts/route";

const post = (body: Record<string, unknown>) =>
  POST(new NextRequest("http://localhost/api/accounts", { method: "POST", body: JSON.stringify({ name: "Cash", type: "checking", balance: 10, ...body }) }));

beforeEach(() => (h.inserted = null));

describe("POST /api/accounts: currency", () => {
  it("uses the chosen currency", async () => {
    expect((await post({ currency: "GBP" })).status).toBe(201);
    expect(h.inserted).toMatchObject({ currency: "GBP" });
  });

  it("defaults to the user's main currency, not USD", async () => {
    await post({});
    expect(h.inserted).toMatchObject({ currency: "EUR" });
  });

  it("rejects an unsupported currency", async () => {
    expect((await post({ currency: "XXX" })).status).toBe(400);
    expect(h.inserted).toBeNull();
  });
});

describe("currency helpers", () => {
  it("gives the symbol for a currency", () => {
    expect(currencySymbol("USD")).toBe("$");
    expect(currencySymbol("EUR")).toBe("€");
    expect(currencySymbol("GBP")).toBe("£");
    expect(currencySymbol("NOPE")).toBe("NOPE");
  });

  it("knows which codes are supported", () => {
    expect(isSupportedCurrency("EUR")).toBe(true);
    expect(isSupportedCurrency("XXX")).toBe(false);
    expect(isSupportedCurrency(undefined)).toBe(false);
  });
});
