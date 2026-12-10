// @vitest-environment node
import { expect, it } from "vitest";
import { inArray } from "drizzle-orm";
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
    const filters = { category: "Other", type: "expense" as const };
    for (const [extra, expected] of [
      [{ toDate: "2025-12-31" }, 0], [{ toDate: "2026-01-31" }, 50], [{ fromDate: "2026-02-01" }, 20],
      [{ combineMatchingCategories: true }, 70], [{ category: "Pet Care" }, 35],
    ] as const) {
      const query = { ...filters, ...extra };
      expect(await getSpendingTotal(a.id, query)).toMatchObject({ total: expected });
      const list = await findTransactions(a.id, query, 50);
      if ("error" in list) throw new Error(list.error);
      expect(list.transactions.reduce((sum, t) => sum + t.amount, 0)).toBe(expected);
    }
    expect(await getSpendingTotal(a.id, filters)).toHaveProperty("error");
    expect(await findTransactions(a.id, filters, 50)).toHaveProperty("error");
  } finally {
    await db.delete(users).where(inArray(users.id, people.map(u => u.id)));
  }
});
