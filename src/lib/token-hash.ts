import { createHash } from "crypto";

/** Emailed link tokens are stored hashed: a copy of the database must not hold usable links. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
