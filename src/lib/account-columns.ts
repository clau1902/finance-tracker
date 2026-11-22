import { getTableColumns } from "drizzle-orm";
import { accounts } from "@/lib/schema";

/**
 * Account columns that hold bank credentials. They must never leave the
 * server: API responses select/return accounts through the helpers below
 * instead of `select()` / `with: { account: true }` / bare `.returning()`.
 */
const SECRET_KEYS = ["externalAccessToken", "externalRefreshToken"] as const;

type SecretKey = (typeof SECRET_KEYS)[number];

/** For `db.select(...)` / `.returning(...)`: every account column except secrets. */
export const publicAccountColumns = Object.fromEntries(
  Object.entries(getTableColumns(accounts)).filter(
    ([key]) => !(SECRET_KEYS as readonly string[]).includes(key)
  )
) as Omit<ReturnType<typeof getTableColumns<typeof accounts>>, SecretKey>;

/** For relational queries: `with: { account: { columns: hiddenAccountSecrets } }`. */
export const hiddenAccountSecrets = Object.fromEntries(
  SECRET_KEYS.map((key) => [key, false])
) as { [K in SecretKey]: false };
