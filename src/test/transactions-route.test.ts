// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { accounts } from "@/lib/schema";

/**
 * Regression tests for the transaction PATCH/DELETE routes.
 * The DB is faked: each select() pops the next queued result, and every
 * insert/update/delete is recorded so tests can assert what was written.
 */
const state = vi.hoisted(() => ({
  selects: [] as unknown[][],
  writes: [] as string[],
  updatedRow: undefined as unknown,
  transactionCalls: 0,
}));

vi.mock("@/lib/api", () => ({
  requireAuth: async () => ({ session: {}, userId: 1, error: null }),
  validateOrigin: () => true,
}));

vi.mock("@/lib/db", () => {
  const thenable = (value: () => unknown) => {
    const chain: Record<string, unknown> = {};
    for (const m of ["from", "where", "for", "set", "values", "limit", "onConflictDoUpdate"]) chain[m] = () => chain;
    chain.returning = () => chain;
    chain.then = (resolve: (v: unknown) => unknown) => resolve(value());
    return chain;
  };
  const tx = {
    select: () => thenable(() => state.selects.shift() ?? []),
    update: (table: unknown) => {
      state.writes.push(`update:${table === accounts ? "accounts" : "transactions"}`);
      return thenable(() => Object.assign([state.updatedRow], { rowCount: 1 }));
    },
    insert: () => ({
      values: () => {
        state.writes.push("insert:merchant_rules");
        return thenable(() => [{ id: 1 }]);
      },
    }),
    delete: (table: unknown) => {
      state.writes.push(`delete:${table === accounts ? "accounts" : "transactions"}`);
      return thenable(() => []);
    },
  };
  return {
    db: {
      transaction: async (cb: (t: typeof tx) => unknown) => {
        state.transactionCalls++;
        return cb(tx);
      },
    },
  };
});

import { PATCH, DELETE } from "@/app/api/transactions/[id]/route";

const existing = {
  id: 5,
  userId: 1,
  accountId: 10,
  categoryId: null,
  description: "Groceries",
  amount: "40.00",
  type: "expense",
  date: new Date("2026-03-01"),
  notes: null,
};

const params = { params: Promise.resolve({ id: "5" }) };
const patch = (body: unknown) =>
  PATCH(
    new NextRequest("http://localhost/api/transactions/5", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    params
  );
const del = () =>
  DELETE(new NextRequest("http://localhost/api/transactions/5", { method: "DELETE" }), params);

beforeEach(() => {
  state.selects = [];
  state.writes = [];
  state.updatedRow = undefined;
  state.transactionCalls = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("PATCH /api/transactions/[id]", () => {
  it("does not touch any balance when the new account isn't the user's", async () => {
    state.selects = [[existing], []]; // transaction found, new account NOT found
    const res = await patch({ accountId: 99 });

    expect(res.status).toBe(404);
    expect(state.writes).toEqual([]); // the old code reversed the old balance first
  });

  it("does not touch any balance when the new category isn't the user's", async () => {
    state.selects = [[existing], []];
    const res = await patch({ categoryId: 99 });

    expect(res.status).toBe(404);
    expect(state.writes).toEqual([]);
  });

  it("returns 404 without writing when the transaction doesn't exist", async () => {
    state.selects = [[]];
    const res = await patch({ amount: 10 });

    expect(res.status).toBe(404);
    expect(state.writes).toEqual([]);
  });

  it("rejects an invalid date before opening a DB transaction", async () => {
    const res = await patch({ date: "not-a-date" });

    expect(res.status).toBe(400);
    expect(state.transactionCalls).toBe(0);
  });

  it("reverses the old effect and applies the new one on a valid edit", async () => {
    state.selects = [[existing], [{ externalAccountId: null }]];
    state.updatedRow = { ...existing, amount: "55.00" };
    const res = await patch({ amount: 55 });

    expect(res.status).toBe(200);
    expect(state.writes).toEqual([
      "update:transactions",
      "update:accounts", // undo the old 40.00 expense
      "update:accounts", // apply the new 55.00 expense
    ]);
  });

  it("leaves TrueLayer-synced account balances alone", async () => {
    state.selects = [[existing], [{ externalAccountId: "tl-123" }]];
    state.updatedRow = { ...existing, amount: "55.00" };
    const res = await patch({ amount: 55 });

    expect(res.status).toBe(200);
    expect(state.writes).toEqual(["update:transactions"]);
  });
});

describe("PATCH: re-categorizing teaches the app", () => {
  it("remembers the merchant and reports how many similar transactions were re-filed", async () => {
    state.selects = [
      [existing], // the transaction (no category yet)
      [{ id: 3, name: "Groceries", type: "expense" }], // the new category
      [{ externalAccountId: null }], // account
      [{ id: 9 }], // Uncategorized category
      [{ id: 11, description: "Groceries" }, { id: 12, description: "Other shop" }], // candidates
    ];
    state.updatedRow = { ...existing, categoryId: 3 };
    const res = await patch({ categoryId: 3 });

    expect(res.status).toBe(200);
    expect(state.writes).toContain("insert:merchant_rules");
    expect((await res.json()).similarUpdated).toBe(1); // only the same merchant
  });

  it("does not remember anything when moving a transaction to Uncategorized", async () => {
    state.selects = [[existing], [{ id: 9, name: "Uncategorized", type: "expense" }], [{ externalAccountId: null }]];
    state.updatedRow = { ...existing, categoryId: 9 };
    const res = await patch({ categoryId: 9 });

    expect(res.status).toBe(200);
    expect(state.writes).not.toContain("insert:merchant_rules");
    expect((await res.json()).similarUpdated).toBe(0);
  });
});

describe("DELETE /api/transactions/[id]", () => {
  it("returns 404 without writing when the transaction doesn't exist", async () => {
    state.selects = [[]];
    const res = await del();

    expect(res.status).toBe(404);
    expect(state.writes).toEqual([]);
  });

  it("deletes the row and reverses the balance for a manual account", async () => {
    state.selects = [[existing], [{ externalAccountId: null }]];
    const res = await del();

    expect(res.status).toBe(200);
    expect(state.writes).toEqual(["delete:transactions", "update:accounts"]);
  });

  it("does not change the balance of a TrueLayer-synced account", async () => {
    state.selects = [[existing], [{ externalAccountId: "tl-123" }]];
    const res = await del();

    expect(res.status).toBe(200);
    expect(state.writes).toEqual(["delete:transactions"]);
  });
});

describe("PATCH: category must fit the transaction type", () => {
  const salary = { id: 4, name: "Salary", type: "income" };
  const groceries = { id: 3, name: "Groceries", type: "expense" };

  it("rejects an income category on an expense, without writing anything", async () => {
    state.selects = [[existing], [salary]];
    const res = await patch({ categoryId: 4 });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('"Salary" is an income category and cannot be used on an expense transaction');
    expect(state.writes).toEqual([]);
  });

  it("rejects turning an expense into income while it keeps an expense category", async () => {
    state.selects = [[{ ...existing, categoryId: 3 }], [groceries]];
    const res = await patch({ type: "income" });

    expect(res.status).toBe(400);
    expect(state.writes).toEqual([]);
  });

  it("allows changing the type together with a matching category", async () => {
    state.selects = [[{ ...existing, categoryId: 3 }], [salary], [{ externalAccountId: null }], [{ id: 9 }], []];
    state.updatedRow = { ...existing, type: "income", categoryId: 4 };
    const res = await patch({ type: "income", categoryId: 4 });

    expect(res.status).toBe(200);
  });

  it("does not re-check the category when an unrelated field changes, so old mismatched rows stay editable", async () => {
    // An income transaction that a bank import filed under the expense-typed "Uncategorized".
    const old = { ...existing, type: "income", categoryId: 9 };
    state.selects = [[old], [{ externalAccountId: null }]];
    state.updatedRow = { ...old, notes: "hello" };
    const res = await patch({ notes: "hello" });

    expect(res.status).toBe(200);
  });

  it("allows Uncategorized on any type, because bank imports use it for income too", async () => {
    state.selects = [[{ ...existing, type: "income" }], [{ id: 9, name: "Uncategorized", type: "expense" }], [{ externalAccountId: null }]];
    state.updatedRow = { ...existing, type: "income", categoryId: 9 };
    const res = await patch({ categoryId: 9 });

    expect(res.status).toBe(200);
  });

  it("lets a transfer use any category", async () => {
    state.selects = [[{ ...existing, type: "transfer" }], [salary], [{ externalAccountId: null }]];
    state.updatedRow = { ...existing, type: "transfer", categoryId: 4 };
    expect((await patch({ categoryId: 4 })).status).toBe(200);
  });
});
