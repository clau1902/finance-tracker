// @vitest-environment node
import { expect, it } from "vitest";
import { inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { users, categories, accounts, transactions } from "@/lib/schema";
import { findTransactions, getSpendingTotal } from "@/lib/chat-queries";

it.skipIf(process.env.TEST_CHAT_CATEGORY_POSTGRES !== "1")("resolves colliding names using only matching transactions owned by the user", async () => {
  const people = await db.insert(users).values(["A", "B"].map(name => ({
    name, email: `${crypto.randomUUID()}@example.test`, password: "unused", currency: "EUR",
  }))).returning();
  const [a, b] = people;
  try {
    const wallets = await db.insert(accounts).values(people.map(user => ({ userId: user.id, name: "Test", currency: "EUR" }))).returning();
    const [regular, legacy, otherUser, petA, petB] = await db.insert(categories).values([
      { userId: a.id, name: "Other", type: "expense" as const },
      { userId: a.id, name: "other", type: "income" as const },
      { userId: b.id, name: "Other", type: "expense" as const },
      { userId: a.id, name: "Pet  Care", type: "income" as const },
      { userId: a.id, name: "Pet Care", type: "income" as const },
    ]).returning();
    const insert = (c: typeof regular, amount: string, day: string) => db.insert(transactions).values({
      userId: c.userId, accountId: wallets.find(w => w.userId === c.userId)!.id, categoryId: c.id,
      type: "expense", description: "Test", amount, date: new Date(day),
    });
    await insert(legacy, "50", "2026-01-01");
    await insert(regular, "20", "2026-02-01");
    await insert(otherUser, "999", "2026-01-01");
    await insert(petA, "35", "2026-01-01");
    expect(petB.id).not.toBe(petA.id);
    const [builtin] = await db.insert(categories).values(["Uncategorized", "uncategorized"].map(name => ({
      userId: a.id, name, type: "expense" as const,
    }))).returning();
    await insert(builtin, "11", "2026-01-01");
    await db.insert(transactions).values({ userId: a.id, accountId: wallets[0].id, description: "Cafe jane@example.com", type: "expense", amount: "3" });
    const filters = { category: "Other", type: "expense" as const };
    for (const [extra, expected] of [
      [{ toDate: "2025-12-31" }, 0], [{ toDate: "2026-01-31" }, 50], [{ fromDate: "2026-02-01" }, 20],
      [{ combineMatchingCategories: true }, 70], [{ category: "Pet Care" }, 35], [{ category: "Uncategorized" }, 14],
      [{ category: "Uncategorized", search: "Cafe [email]" }, 3],
    ] as const) {
      const query = { ...filters, ...extra };
      expect(await getSpendingTotal(a.id, query)).toMatchObject({ total: expected });
      const list = await findTransactions(a.id, query, 50);
      if ("error" in list) throw new Error(list.error);
      expect(list.transactions.reduce((sum, t) => sum + t.amount, 0)).toBe(expected);
    }
    const [lowercase] = await db.insert(categories).values({ userId: b.id, name: "uncategorized", type: "expense" }).returning();
    await insert(lowercase, "7", "2026-01-01");
    await db.insert(transactions).values({ userId: b.id, accountId: wallets[1].id, description: "Unassigned", type: "expense", amount: "5" });
    const unassigned = { type: "expense" as const, category: "Uncategorized" };
    expect(await getSpendingTotal(b.id, unassigned)).toHaveProperty("error", expect.stringContaining("combine"));
    expect(await findTransactions(b.id, unassigned, 10)).toHaveProperty("error", expect.stringContaining("combine"));
    const combined = { ...unassigned, combineMatchingCategories: true };
    expect(await getSpendingTotal(b.id, combined)).toMatchObject({ total: 12, count: 2 });
    expect(await findTransactions(b.id, combined, 10)).toMatchObject({ shown: 2, totalMatching: 2 });
    expect(await getSpendingTotal(b.id, { ...unassigned, search: "Unassigned" })).toMatchObject({ total: 5 });
    await db.execute(sql`insert into transactions (user_id, account_id, category_id, description, type, amount)
      select ${a.id}, ${wallets[0].id}, ${regular.id}, 'Unrelated reference ' || n, 'expense', 1
      from generate_series(1, 1000) n`);
    for (const [description, search] of [
      ["Cafe 123 jane@example.com", "Cafe [email]"],
      ["Card 4444 3333 2222 1111", "Card [card ending 1111]"],
      ["Shop\u200bfront  Plaza", "shopfront plaza"],
      ["😀".repeat(2050), "[long text omitted]"],
      ["x".repeat(140), "x…"],
      ["Corner\u2028Shop", "Corner Shop"],
      ["Cafe\u000bLuna", "Cafe Luna"],
      ["МАГАЗИН", "магазин"],
      ["АПТЕКА jane@example.com", "аптека [email]"],
      ["Discount 50%_off", "50%_off"],
      ["cafe ano", "CAFÉ Año"],
    ]) {
      await db.insert(transactions).values({ userId: a.id, accountId: wallets[0].id, categoryId: petA.id,
        description, type: "expense", amount: "4" });
      await db.insert(transactions).values({ userId: b.id, accountId: wallets[1].id, categoryId: otherUser.id,
        description, type: "expense", amount: "999" });
      const narrow = { category: "Pet Care", type: "expense" as const, search };
      expect(await findTransactions(a.id, narrow, 1), search).toMatchObject({ shown: 1, totalMatching: 1 });
      expect(await getSpendingTotal(a.id, narrow)).toMatchObject({ total: 4 });
      if (search === "магазин") {
        expect(await findTransactions(a.id, { search }, 1)).toMatchObject({ totalMatching: 1 });
        expect(await getSpendingTotal(a.id, { search, type: "expense" })).toMatchObject({ total: 4 });
      }
    }
    expect(await findTransactions(a.id, { search: "absent merchant" }, 1)).toMatchObject({ shown: 0, totalMatching: 0 });
    // Hold the final account join until another matching category gains an expense.
    // The earlier category lookup can still read transactions and select petA.
    for (const lookup of ["list", "total"] as const) {
      const query = { type: "expense" as const, category: "Pet Care", search: "Concurrent" + lookup };
      await db.insert(transactions).values({ userId: a.id, accountId: wallets[0].id, categoryId: petA.id,
        description: query.search, type: "expense", amount: "9" });
      let reading: Promise<unknown> | undefined;
      try {
        await db.transaction(async tx => {
          await tx.execute(sql`lock table accounts in access exclusive mode`);
          reading = lookup === "list" ? findTransactions(a.id, query, 10) : getSpendingTotal(a.id, query);
          let blocked = false;
          for (let i = 0; i < 100 && !blocked; i++) {
            const locks = await tx.execute(sql`select 1 from pg_locks where relation = 'accounts'::regclass
              and not granted and pg_backend_pid() = any(pg_blocking_pids(pid))`);
            blocked = locks.rows.length > 0;
            if (!blocked) await new Promise(resolve => setTimeout(resolve, 10));
          }
          expect(blocked).toBe(true);
          await tx.insert(transactions).values({ userId: a.id, accountId: wallets[0].id, categoryId: petB.id,
            description: query.search, type: "expense", amount: "100" });
        });
      } finally {
        const result = await reading;
        expect(result).toMatchObject(lookup === "list" ? { totalMatching: 1, shown: 1 } : { total: 9 });
      }
    }
    expect(await getSpendingTotal(a.id, filters)).toHaveProperty("error");
    expect(await findTransactions(a.id, filters, 50)).toHaveProperty("error");
  } finally {
    await db.delete(users).where(inArray(users.id, people.map(u => u.id)));
  }
});
