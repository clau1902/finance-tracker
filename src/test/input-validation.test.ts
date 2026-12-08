// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

/** Bad input must be answered with 400 before anything touches the database. */
const dbCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock("@/lib/api", () => ({
  requireAuth: async () => ({ session: {}, userId: 1, error: null }),
  applyRateLimit: () => null,
  validateOrigin: () => true,
}));

vi.mock("@/lib/db", () => {
  const touch = () => {
    dbCalls.count++;
    throw new Error("database must not be reached");
  };
  return {
    db: {
      select: touch,
      insert: touch,
      update: touch,
      delete: touch,
      transaction: touch,
      query: { transactions: { findMany: touch }, budgets: { findMany: touch } },
    },
  };
});

import { GET as listTransactions } from "@/app/api/transactions/route";
import { GET as listBudgets } from "@/app/api/budgets/route";
import { DELETE as deleteBudget } from "@/app/api/budgets/[id]/route";
import { PATCH as patchTransaction } from "@/app/api/transactions/[id]/route";
import { POST as chat } from "@/app/api/chat/route";

const get = (url: string) => new NextRequest(`http://localhost${url}`);
const withId = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  dbCalls.count = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/transactions", () => {
  it.each([
    "limit=abc",
    "limit=0",
    "limit=-1",
    "limit=500",
    "offset=-1",
    "offset=x",
    "accountId=abc",
    "categoryId=1.5",
    "from=not-a-date",
    "to=not-a-date",
  ])("returns 400 for ?%s", async (query) => {
    const res = await listTransactions(get(`/api/transactions?${query}`));
    expect(res.status).toBe(400);
    expect(dbCalls.count).toBe(0);
  });
});

describe("GET /api/budgets", () => {
  it.each(["month=abc", "month=13", "month=0", "year=abc", "year=1999"])(
    "returns 400 for ?%s",
    async (query) => {
      const res = await listBudgets(get(`/api/budgets?${query}`));
      expect(res.status).toBe(400);
      expect(dbCalls.count).toBe(0);
    }
  );
});

describe("id route parameters", () => {
  it.each(["12abc", "-3", "0", "1.5", "abc"])("DELETE /api/budgets/%s returns 400", async (id) => {
    const res = await deleteBudget(
      new NextRequest(`http://localhost/api/budgets/${id}`, { method: "DELETE" }),
      withId(id)
    );
    expect(res.status).toBe(400);
    expect(dbCalls.count).toBe(0);
  });

  it("PATCH /api/transactions/12abc returns 400", async () => {
    const res = await patchTransaction(
      new NextRequest("http://localhost/api/transactions/12abc", {
        method: "PATCH",
        body: JSON.stringify({ amount: 5 }),
      }),
      withId("12abc")
    );
    expect(res.status).toBe(400);
    expect(dbCalls.count).toBe(0);
  });
});

describe("POST /api/chat", () => {
  const post = (body: string) =>
    chat(new NextRequest("http://localhost/api/chat", { method: "POST", body }));

  it("returns 400 for malformed JSON", async () => {
    expect((await post("{not json")).status).toBe(400);
  });

  it.each([
    ["missing messages", "{}"],
    ["messages not an array", JSON.stringify({ messages: "hi" })],
    ["empty messages", JSON.stringify({ messages: [] })],
    ["too many messages", JSON.stringify({ messages: Array(201).fill({ role: "user", parts: [{ type: "text", text: "Hi" }] }) })],
  ])("returns 400 for %s", async (_name, body) => {
    expect((await post(body)).status).toBe(400);
  });
});
