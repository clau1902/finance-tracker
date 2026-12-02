import { safeError } from "@/lib/safe-error";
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

    // Remove emailed links that have expired (non-fatal).
    try {
      const { purgeExpiredTokens } = await import("@/lib/token-cleanup");
      await purgeExpiredTokens();
    } catch (err) {
      console.error("[auth] Expired link cleanup failed:", safeError(err));
    }

    // Remove old usage measurements (non-fatal).
    try {
      const { purgeOldAiUsage } = await import("@/lib/ai-usage");
      await purgeOldAiUsage();
    } catch (err) {
      console.error("[ai-usage] Cleanup failed:", safeError(err));
    }

    // Drop bank credentials that outlived our own limits (non-fatal).
    try {
      const { purgeExpiredBankCredentials } = await import("@/lib/bank-sync");
      const purged = await purgeExpiredBankCredentials();
      if (purged > 0) console.log(`[bank] Removed expired credentials for ${purged} account(s)`);
    } catch (err) {
      console.error("[bank] Credential cleanup failed:", safeError(err));
    }

    // Encrypt any bank tokens stored before encryption existed (non-fatal).
    try {
      if (!process.env.BANK_TOKEN_KEY) {
        console.warn("[bank] BANK_TOKEN_KEY is not set: connecting a bank will fail until it is. Generate one with: openssl rand -base64 32");
      } else {
        const { encryptLegacyBankCredentials } = await import("@/lib/bank-sync");
        const n = await encryptLegacyBankCredentials();
        if (n > 0) console.log(`[bank] Encrypted stored credentials for ${n} account(s)`);
      }
    } catch (err) {
      console.error("[bank] Credential encryption failed:", safeError(err));
    }
  } catch (err) {
    console.error("[db] Migration failed:", safeError(err));
    throw err;
  }
}
