import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { transactions, accounts, categories } from "@/lib/schema";
import { categoryFitsType, categoryMismatchMessage } from "@/lib/transaction-rules";
import { eq, desc, and, gte, lte, sql, ilike, or } from "drizzle-orm";
import { hiddenAccountSecrets } from "@/lib/account-columns";
import { requireAuth, applyRateLimit, validateOrigin } from "@/lib/api";
import { transactionSchema } from "@/lib/validate";
import { balanceEffect } from "@/lib/balance";
import { parseDate, parseRangeEnd } from "@/lib/dates";
import { escapeLike, parseOptionalId, parsePagination } from "@/lib/params";
import { safeError } from "@/lib/safe-error";

export async function GET(req: NextRequest) {
  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`tx-get:${userId}`);
  if (rl) return rl;

  try {
    const { searchParams } = new URL(req.url);
    const type = searchParams.get("type");
    const from = searchParams.get("from");
    const to = searchParams.get("to");

    const accountId = parseOptionalId(searchParams.get("accountId"));
    const categoryId = parseOptionalId(searchParams.get("categoryId"));
    if (accountId === null || categoryId === null) {
      return NextResponse.json({ error: "Invalid accountId or categoryId" }, { status: 400 });
    }
    const page = parsePagination(searchParams);
    if (!page) {
      return NextResponse.json(
        { error: "Invalid pagination: limit must be 1-200 and offset >= 0" },
        { status: 400 }
      );
    }
    const { limit, offset } = page;

    const conditions = [eq(transactions.userId, userId!)];
    if (accountId) conditions.push(eq(transactions.accountId, accountId));
    if (type === "income" || type === "expense" || type === "transfer") conditions.push(eq(transactions.type, type as "income" | "expense" | "transfer"));
    if (categoryId) conditions.push(eq(transactions.categoryId, categoryId));
    if (from) {
      const fromDate = parseDate(from);
      if (!fromDate) return NextResponse.json({ error: "Invalid 'from' date" }, { status: 400 });
      conditions.push(gte(transactions.date, fromDate));
    }
    if (to) {
      // A date-only "to" includes that whole day.
      const toDate = parseRangeEnd(to);
      if (!toDate) return NextResponse.json({ error: "Invalid 'to' date" }, { status: 400 });
      conditions.push(lte(transactions.date, toDate));
    }
    const search = searchParams.get("search");
    if (search) {
      const pattern = `%${escapeLike(search)}%`;
      conditions.push(or(ilike(transactions.description, pattern), ilike(transactions.notes, pattern))!);
    }

    const rows = await db.query.transactions.findMany({
      where: and(...conditions),
      with: { category: true, account: { columns: hiddenAccountSecrets } },
      orderBy: [desc(transactions.date)],
      limit,
      offset,
    });

    return NextResponse.json(rows);
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to fetch transactions" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`tx-post:${userId}`, 30);
  if (rl) return rl;

  try {
    const body = await req.json();
    const result = transactionSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: "Invalid input", details: result.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const { description, amount, type, categoryId, accountId, date, notes } = result.data;

    // Verify the account belongs to this user
    const [account] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId!)));
    if (!account) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    // Verify the category belongs to this user (if provided)
    if (categoryId) {
      const [cat] = await db
        .select({ id: categories.id, name: categories.name, type: categories.type })
        .from(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.userId, userId!)));
      if (!cat) {
        return NextResponse.json({ error: "Category not found" }, { status: 404 });
      }
      if (!categoryFitsType(cat, type)) {
        return NextResponse.json(
          { error: categoryMismatchMessage(cat, type) },
          { status: 400 }
        );
      }
    }

    const txDate = parseDate(date);
    if (!txDate) return NextResponse.json({ error: "Invalid date" }, { status: 400 });

    // Insert and balance update commit together or not at all.
    const transaction = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(transactions)
        .values({
          userId: userId!,
          description,
          amount: String(amount),
          type,
          categoryId: categoryId ?? null,
          accountId,
          date: txDate,
          notes: notes ?? null,
        })
        .returning();

      // Accounts synced from TrueLayer get their balance from the bank.
      const delta = balanceEffect(type, amount);
      if (!account.externalAccountId && delta !== 0) {
        await tx
          .update(accounts)
          .set({ balance: sql`balance + ${delta}` })
          .where(eq(accounts.id, accountId));
      }
      return created;
    });

    return NextResponse.json(transaction, { status: 201 });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to create transaction" }, { status: 500 });
  }
}
