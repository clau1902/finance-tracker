import { NextResponse } from "next/server";
import { applyRateLimit, requireAuth } from "@/lib/api";
import { getUserExport } from "@/lib/user-export";
import { safeError } from "@/lib/safe-error";

/** Everything the app holds about the signed-in user, as one JSON file. */
export async function GET() {
  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`user-export:${userId}`, 5);
  if (rl) return rl;

  try {
    const data = await getUserExport(userId!);
    if (!data) return NextResponse.json({ error: "Account not found" }, { status: 404 });

    const day = data.exportedAt.slice(0, 10);
    return new NextResponse(JSON.stringify(data, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="financetrack-data-${day}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error(safeError(err));
    return NextResponse.json({ error: "Failed to export your data" }, { status: 500 });
  }
}
