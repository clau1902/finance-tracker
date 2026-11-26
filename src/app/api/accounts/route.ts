
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { accounts } from "@/lib/schema";
import { eq } from "drizzle-orm";
import { requireAuth, applyRateLimit, validateOrigin } from "@/lib/api";
import { accountSchema } from "@/lib/validate";
import { getUserCurrency } from "@/lib/user-currency";
import { publicAccountColumns } from "@/lib/account-columns";
import { safeError } from "@/lib/safe-error";

export async function GET() {
  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`accounts-get:${userId}`);
  if (rl) return rl;

  try {
    const rows = await db
      .select(publicAccountColumns)
      .from(accounts)
      .where(eq(accounts.userId, userId!));
    return NextResponse.json(rows);
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to fetch accounts" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`accounts-post:${userId}`, 10);
  if (rl) return rl;

  try {
    const body = await req.json();
    const result = accountSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: "Invalid input", details: result.error.issues },
        { status: 400 }
      );
    }

    const { name, type, balance, color, currency } = result.data;
    // A new account is in the chosen currency, else the user's main one (never silently USD).
    const accountCurrency = currency ?? (await getUserCurrency(userId!));
    const [account] = await db
      .insert(accounts)
      .values({
        userId: userId!,
        name,
        type,
        balance: String(balance),
        color: color ?? "#0d9488",
        currency: accountCurrency,
      })
      .returning(publicAccountColumns);

    return NextResponse.json(account, { status: 201 });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to create account" }, { status: 500 });
  }
}
