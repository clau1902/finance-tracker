// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { merchantRules, transactions } from "@/lib/schema";
import type { TrueLayerTransaction } from "@/lib/truelayer";

const state = vi.hoisted(() => ({
  selects: [] as unknown[][],
  inserts: [] as { table: unknown; values: unknown }[],
  updates: [] as unknown[],
}));

vi.mock("@/lib/db", () => {
  const thenable = (value: () => unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ["from", "where", "limit", "returning", "onConflictDoUpdate"]) c[m] = () => c;
    c.then = (resolve: (v: unknown) => unknown) => resolve(value());
    return c;
  };
  const ex = {
    select: () => thenable(() => state.selects.shift() ?? []),
    insert: (table: unknown) => ({
      values: (values: unknown) => {
        state.inserts.push({ table, values });
        return thenable(() => [{ id: 99 }]);
      },
    }),
    update: () => ({
      set: (values: unknown) => {
        return { where: (condition: SQL) => {
          const query = new PgDialect().sqlToQuery(condition);
          state.updates.push({ values, query });
          const ids = query.sql.match(/"transactions"\."id" in \(([^)]+)\)/)?.[1];
          return { rowCount: ids?.split(",").length ?? 0 };
        } };
      },
    }),
  };
  return { db: ex };
});

import { importBankTransactions, rememberMerchantCategory } from "@/lib/bank-import";

const tl = (over: Partial<TrueLayerTransaction>): TrueLayerTransaction => ({
  transaction_id: "t1",
  timestamp: "2026-03-10T10:00:00Z",
  description: "PAGO XYZ",
  amount: -10,
  currency: "EUR",
  transaction_type: "DEBIT",
  ...over,
});

const userCategories = [
  { id: 1, name: "Groceries" },
  { id: 2, name: "Salary" },
];

beforeEach(() => {
  state.selects = [];
  state.inserts = [];
  state.updates = [];
});

describe("importBankTransactions", () => {
  it("categorizes new transactions, skips known and duplicate ones, and flags transfers", async () => {
    state.selects = [
      [{ externalId: "old" }], // already imported
      [{ id: 9 }], // Uncategorized category
      userCategories,
      [], // no remembered merchant rules
    ];

    const result = await importBankTransactions({
      userId: 1,
      accountId: 7,
      bankTransactions: [
        tl({ transaction_id: "old", description: "MERCADONA" }),
        tl({ transaction_id: "a", description: "MERCADONA 0123 MADRID", amount: -42.5 }),
        tl({ transaction_id: "a", description: "MERCADONA 0123 MADRID", amount: -42.5 }), // same batch
        tl({ transaction_id: "b", description: "PAGO TARJETA TIENDA RARA" }),
        tl({ transaction_id: "c", description: "NOMINA EMPRESA SA", amount: 2000, transaction_type: "CREDIT" }),
        tl({ transaction_id: "d", description: "Transfer to savings" }),
      ],
    });

    expect(result).toEqual({ imported: 4, categorized: 2 });
    const rows = state.inserts.find((i) => i.table === transactions)!.values as Array<{
      externalId: string; categoryId: number | null; type: string; amount: string;
    }>;
    expect(rows.map((r) => [r.externalId, r.categoryId, r.type])).toEqual([
      ["a", 1, "expense"], // Groceries by keyword
      ["b", 9, "expense"], // unknown -> Uncategorized
      ["c", 2, "income"], // Salary by keyword
      ["d", null, "transfer"], // transfers carry no category
    ]);
    expect(rows[0].amount).toBe("42.5");
  });

  it("prefers the user's remembered merchant rule over the keyword rules", async () => {
    state.selects = [[], [{ id: 9 }], [...userCategories, { id: 5, name: "Eating" }], [
      { key: "mercadona madrid", categoryId: 5 },
    ]];

    await importBankTransactions({
      userId: 1,
      accountId: 7,
      bankTransactions: [tl({ transaction_id: "a", description: "MERCADONA 0123 MADRID" })],
    });

    const rows = state.inserts.find((i) => i.table === transactions)!.values as Array<{ categoryId: number }>;
    expect(rows[0].categoryId).toBe(5);
  });

  it("falls back to Uncategorized when the user has no matching category", async () => {
    state.selects = [[], [{ id: 9 }], [{ id: 2, name: "Salary" }], []]; // no Groceries category

    const result = await importBankTransactions({
      userId: 1,
      accountId: 7,
      bankTransactions: [tl({ transaction_id: "a", description: "MERCADONA" })],
    });

    const rows = state.inserts.find((i) => i.table === transactions)!.values as Array<{ categoryId: number }>;
    expect(rows[0].categoryId).toBe(9);
    expect(result.categorized).toBe(0);
  });

  it("does nothing when everything was already imported", async () => {
    state.selects = [[{ externalId: "a" }]];
    const result = await importBankTransactions({
      userId: 1,
      accountId: 7,
      bankTransactions: [tl({ transaction_id: "a" })],
    });
    expect(result).toEqual({ imported: 0, categorized: 0 });
    expect(state.inserts).toEqual([]);
  });
});

describe("rememberMerchantCategory", () => {
  it("stores the rule and re-files only the same merchant's uncategorized transactions", async () => {
    state.selects = [
      [{ id: 9 }], // Uncategorized category
      [
        { id: 1, description: "MERCADONA 0123 MADRID" },
        { id: 2, description: "LIDL SUPERMERCADOS" },
        { id: 3, description: "Mercadona 9999 madrid" },
      ],
    ];

    const { db } = await import("@/lib/db");
    const count = await rememberMerchantCategory(db as never, {
      userId: 1,
      label: "MERCADONA 0555 MADRID",
      categoryId: 1,
    });

    expect(count).toBe(2); // ids 1 and 3, not the Lidl one
    const rule = state.inserts.find((i) => i.table === merchantRules)!.values;
    expect(rule).toEqual({ userId: 1, merchantKey: "mercadona madrid", categoryId: 1 });
    expect(state.updates).toEqual([{ values: { categoryId: 1 }, query: expect.objectContaining({
      sql: expect.stringContaining('"transactions"."id" in ($5, $6)'),
      params: [1, 9, "income", "expense", 1, 3],
    }) }]);
  });

  it("does nothing when the label has no usable merchant words", async () => {
    const { db } = await import("@/lib/db");
    const count = await rememberMerchantCategory(db as never, {
      userId: 1,
      label: "12 34 56",
      categoryId: 1,
    });
    expect(count).toBe(0);
    expect(state.inserts).toEqual([]);
  });
});

it("refuses a merchant collision added after the proposal before remembering or filing anything", async () => {
  const label = "Shop alice@example.com";
  state.selects = [[{ id: 9 }], [{ id: 1, description: label }, { id: 2, description: "Shop Alice Florist" }]];
  const { db } = await import("@/lib/db");
  await expect(rememberMerchantCategory(db as never, {
    userId: 1, label, categoryId: 1, type: "expense", expectedDisplayKey: "shop email",
  })).rejects.toThrow("Choose the transactions");
  expect(state.inserts).toEqual([]);
  expect(state.updates).toEqual([]);
});
