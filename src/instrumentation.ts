export const runtime = "nodejs";

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  const { db } = await import("@/lib/db");
  const path = await import("path");

  const migrationsFolder = path.join(process.cwd(), "drizzle");

  try {
    await migrate(db, { migrationsFolder });
    console.log("[db] Migrations applied successfully");

    // Drop bank credentials that outlived our own limits (non-fatal).
    try {
      const { purgeExpiredBankCredentials } = await import("@/lib/bank-sync");
      const purged = await purgeExpiredBankCredentials();
      if (purged > 0) console.log(`[bank] Removed expired credentials for ${purged} account(s)`);
    } catch (err) {
      console.error("[bank] Credential cleanup failed:", err);
    }
  } catch (err) {
    console.error("[db] Migration failed:", err);
    throw err;
  }
}
