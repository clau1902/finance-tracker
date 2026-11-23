import { and, eq, gte, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, categories, transactions } from "@/lib/schema";
import { detectRecurring, type RecurringPayment } from "@/lib/recurring";

/** How far back to look. Six months is enough to see a monthly rhythm at least five times. */
export const RECURRING_WINDOW_DAYS = 190;

/** The user's recurring payments, detected from their recent transactions. */
export async function getRecurringPayments(userId: number, now: Date = new Date()): Promise<RecurringPayment[]> {
  const since = new Date(now.getTime() - RECURRING_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const rows = await db
    .select({
      id: transactions.id,
      description: transactions.description,
      amount: transactions.amount,
      type: transactions.type,
      date: transactions.date,
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      currency: accounts.currency,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(eq(transactions.userId, userId), ne(transactions.type, "transfer"), gte(transactions.date, since)));

  return detectRecurring(
    rows.map((r) => ({ ...r, amount: parseFloat(String(r.amount)) })),
    now
  );
}
