// @vitest-environment node
import { expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { getOrCreateUncategorizedId, rememberMerchantCategory } from "@/lib/bank-import";
import { users, categories, accounts, transactions, merchantRules } from "@/lib/schema";

it.skipIf(process.env.TEST_MERCHANT_POSTGRES !== "1")("only the winning confirmation changes the expense and rule", async () => {
  const [user] = await db.insert(users).values({ name: "Test", email: `${crypto.randomUUID()}@example.test`, password: "unused" }).returning();
  const userId = user.id;
  let waiting: Promise<number> | undefined;
  try {
    const [account] = await db.insert(accounts).values({ name: "Test", userId }).returning();
    const [first, second] = await db.insert(categories).values(
      ["First", "Second"].map(name => ({ name, userId, type: "expense" as const }))
    ).returning();
    const label = "Example Shop";
    const [expense] = await db.insert(transactions).values({ userId, accountId: account.id, description: label, amount: "10", type: "expense" }).returning();
    const options = { userId, label, expectedDisplayKey: "example shop", type: "expense" as const };
    // Hold the winner uncommitted while the other transaction reads the old row.
    await db.transaction(async tx => {
      expect(await rememberMerchantCategory(tx, { ...options, categoryId: first.id })).toBe(1);
      const pid = Number((await tx.execute(sql`select pg_backend_pid() as pid`)).rows[0].pid);
      let secondPid = 0;
      waiting = db.transaction(async other => {
        secondPid = Number((await other.execute(sql`select pg_backend_pid() as pid`)).rows[0].pid);
        return rememberMerchantCategory(other, { ...options, categoryId: second.id });
      });
      const until = Date.now() + 3000;
      while (true) {
        const blockers = await tx.execute(sql`select ${pid}::int = any(pg_blocking_pids(${secondPid}::int)) as blocked`);
        if (blockers.rows[0].blocked) break;
        if (Date.now() > until) throw new Error("Second confirmation did not reach the lock");
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    });
    expect(await waiting).toBe(0);
    expect(await db.select().from(categories).where(eq(categories.userId, userId))).toHaveLength(2);
    const ids = await Promise.all([getOrCreateUncategorizedId(userId), getOrCreateUncategorizedId(userId)]);
    expect(ids[0]).toBe(ids[1]);
    expect(await db.select().from(categories).where(eq(categories.userId, userId))).toHaveLength(3);
    expect((await db.select().from(transactions).where(eq(transactions.id, expense.id)))[0].categoryId).toBe(first.id);
    expect((await db.select().from(merchantRules).where(eq(merchantRules.userId, userId)))[0].categoryId).toBe(first.id);
  } finally {
    await waiting?.catch(() => undefined);
    await db.delete(users).where(eq(users.id, userId));
  }
});
