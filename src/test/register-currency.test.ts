// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ inserted: [] as { table: unknown; values: Record<string, unknown> }[] }));

vi.mock("@/lib/api", () => ({ applyRateLimit: () => null, validateOrigin: () => true }));
vi.mock("bcryptjs", () => ({ default: { hash: async () => "hashed" } }));
vi.mock("@/lib/db", () => {
  const select = () => ({ from: () => ({ where: async () => [] }) });
  const insert = (table: unknown) => ({
    values: (values: Record<string, unknown>) => {
      h.inserted.push({ table, values });
      return Object.assign(Promise.resolve([{ id: 7 }]), { returning: async () => [{ id: 7 }] });
    },
  });
  return { db: { select, insert } };
});

import { POST } from "@/app/api/register/route";
import { users, accounts } from "@/lib/schema";

const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/register", { method: "POST", body: JSON.stringify(body) }));
const valid = { name: "Ana", email: "ana@example.com", password: "a-long-password-1", currency: "EUR" };

beforeEach(() => {
  h.inserted = [];
});

describe("register: currency chosen at sign-up", () => {
  it("stores it on the user and on the starter account", async () => {
    expect((await post(valid)).status).toBe(201);
    expect(h.inserted.find((i) => i.table === users)?.values.currency).toBe("EUR");
    expect(h.inserted.find((i) => i.table === accounts)?.values.currency).toBe("EUR");
  });

  it("rejects a missing or unsupported currency without creating anything", async () => {
    const without: Record<string, unknown> = { ...valid };
    delete without.currency;
    for (const body of [without, { ...valid, currency: "XXX" }, { ...valid, currency: "eur" }, { ...valid, currency: "" }]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(h.inserted).toEqual([]);
  });
});
