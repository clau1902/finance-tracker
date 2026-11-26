import { NextRequest, NextResponse } from "next/server";
import { parseId } from "@/lib/params";
import { db } from "@/lib/db";
import { transactions, accounts, categories } from "@/lib/schema";
import { eq, and, sql } from "drizzle-orm";
import { requireAuth, validateOrigin } from "@/lib/api";
import { transactionPatchSchema } from "@/lib/validate";
import { balanceEffect, type TransactionType } from "@/lib/balance";
import { parseDate } from "@/lib/dates";
import { rememberMerchantCategory } from "@/lib/bank-import";
import { categoryFitsType, categoryMismatchMessage } from "@/lib/transaction-rules";
import { safeError } from "@/lib/safe-error";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Loads (and row-locks) a transaction owned by the user. */
async function getOwnedTransaction(tx: Tx, txId: number, userId: number) {
  const [row] = await tx
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, txId), eq(transactions.userId, userId)))
    .for("update");
  return row ?? null;
}

async function getExternalAccountId(tx: Tx, accountId: number) {
  const [acct] = await tx
    .select({ externalAccountId: accounts.externalAccountId })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  return acct?.externalAccountId ?? null;
}

/**
 * Adds `delta` to an account balance. Accounts synced from TrueLayer
 * (externalAccountId set) get their balance from the bank, so they are skipped.
 */
async function adjustBalance(
  tx: Tx,
  accountId: number,
  externalAccountId: string | null,
  delta: number
) {
  if (externalAccountId || delta === 0) return;
  await tx
    .update(accounts)
    .set({ balance: sql`balance + ${delta}` })
    .where(eq(accounts.id, accountId));
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  try {
    const { id } = await params;
    const txId = parseId(id);
    if (txId === null) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

    // Delete and balance reversal commit together or not at all.
    const found = await db.transaction(async (tx) => {
      const existing = await getOwnedTransaction(tx, txId, userId!);
      if (!existing) return false;

      const externalId = await getExternalAccountId(tx, existing.accountId);
      await tx.delete(transactions).where(eq(transactions.id, txId));
      await adjustBalance(
        tx,
        existing.accountId,
        externalId,
        -balanceEffect(existing.type as TransactionType, existing.amount)
      );
      return true;
    });

    if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to delete" }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  try {
    const { id } = await params;
    const txId = parseId(id);
    if (txId === null) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

    const body = await req.json();
    const result = transactionPatchSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: "Invalid input", details: result.error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    const data = result.data;

    let newDate: Date | undefined;
    if (data.date) {
      const parsed = parseDate(data.date);
      if (!parsed) return NextResponse.json({ error: "Invalid date" }, { status: 400 });
      newDate = parsed;
    }

    // Everything below runs in one DB transaction. All validation happens
    // before the first write, and any failure rolls the whole edit back, so a
    // rejected edit can never leave an account balance changed.
    const outcome = await db.transaction(async (tx) => {
      const existing = await getOwnedTransaction(tx, txId, userId!);
      if (!existing) return { status: 404, message: "Not found" } as const;

      if (data.accountId && data.accountId !== existing.accountId) {
        const [acct] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.id, data.accountId), eq(accounts.userId, userId!)));
        if (!acct) return { status: 404, message: "Account not found" } as const;
      }

      // The type and category this edit would leave the transaction with.
      const finalType = (data.type ?? existing.type) as TransactionType;
      const finalCategoryId = data.categoryId !== undefined ? data.categoryId : existing.categoryId;
      const categoryChanged = data.categoryId != null && data.categoryId !== existing.categoryId;

      let newCategoryName: string | null = null;
      // Check whenever the category or the type changes, not when an unrelated field does,
      // so old rows that already mix them can still have their notes or amount edited.
      if (finalCategoryId != null && (categoryChanged || finalType !== existing.type)) {
        const [cat] = await tx
          .select({ id: categories.id, name: categories.name, type: categories.type })
          .from(categories)
          .where(and(eq(categories.id, finalCategoryId), eq(categories.userId, userId!)));
        if (!cat) return { status: 404, message: "Category not found" } as const;
        if (!categoryFitsType(cat, finalType)) {
          return {
            status: 400,
            message: categoryMismatchMessage(cat, finalType),
          } as const;
        }
        if (categoryChanged) newCategoryName = cat.name;
      }

      const oldExternalId = await getExternalAccountId(tx, existing.accountId);

      const [updated] = await tx
        .update(transactions)
        .set({
          description: data.description ?? existing.description,
          amount: data.amount != null ? String(data.amount) : existing.amount,
          type: data.type ?? existing.type,
          categoryId: data.categoryId !== undefined ? data.categoryId : existing.categoryId,
          accountId: data.accountId ?? existing.accountId,
          date: newDate ?? existing.date,
          notes: data.notes !== undefined ? data.notes : existing.notes,
        })
        .where(eq(transactions.id, txId))
        .returning();

      // Undo the old effect on the old account, apply the new one on the new account.
      await adjustBalance(
        tx,
        existing.accountId,
        oldExternalId,
        -balanceEffect(existing.type as TransactionType, existing.amount)
      );
      const newExternalId =
        updated.accountId === existing.accountId
          ? oldExternalId
          : await getExternalAccountId(tx, updated.accountId);
      await adjustBalance(
        tx,
        updated.accountId,
        newExternalId,
        balanceEffect(updated.type as TransactionType, updated.amount)
      );

      // Re-categorizing teaches the app: remember "this merchant -> this category"
      // for future bank imports and re-file the same merchant's uncategorized ones.
      let similarUpdated = 0;
      if (
        newCategoryName !== null &&
        newCategoryName.toLowerCase() !== "uncategorized" &&
        updated.type !== "transfer" &&
        updated.categoryId !== null
      ) {
        similarUpdated = await rememberMerchantCategory(tx, {
          userId: userId!,
          label: updated.description,
          categoryId: updated.categoryId,
        });
      }

      return { updated, similarUpdated } as const;
    });

    if ("status" in outcome) {
      return NextResponse.json({ error: outcome.message }, { status: outcome.status });
    }
    return NextResponse.json({ ...outcome.updated, similarUpdated: outcome.similarUpdated });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to update" }, { status: 500 });
  }
}
