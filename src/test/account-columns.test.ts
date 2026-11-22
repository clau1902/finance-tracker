// @vitest-environment node
import { describe, it, expect } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "@/lib/schema";
import { publicAccountColumns, hiddenAccountSecrets } from "@/lib/account-columns";

// Mock driver: builds real SQL without connecting to a database.
const db = drizzle.mock({ schema });
const SECRET_COLUMN = "truelayer_access_token";

describe("account secrets never leave the server", () => {
  it("the unsafe default query does include the token (so this test is meaningful)", () => {
    expect(db.select().from(schema.accounts).toSQL().sql).toContain(SECRET_COLUMN);
  });

  it("publicAccountColumns omits the token but keeps normal columns", () => {
    const sql = db.select(publicAccountColumns).from(schema.accounts).toSQL().sql;
    expect(sql).not.toContain(SECRET_COLUMN);
    expect(sql).toContain('"balance"');
    expect(sql).toContain('"truelayer_account_id"');
  });

  it("works for INSERT/UPDATE ... RETURNING", () => {
    const sql = db
      .update(schema.accounts)
      .set({ name: "x" })
      .returning(publicAccountColumns)
      .toSQL().sql;
    expect(sql).not.toContain(SECRET_COLUMN);
  });

  it("hiddenAccountSecrets removes the token from the account relation", () => {
    const sql = db.query.transactions
      .findMany({ with: { category: true, account: { columns: hiddenAccountSecrets } } })
      .toSQL().sql;
    expect(sql).not.toContain(SECRET_COLUMN);
    expect(sql).toContain("account");
  });
});
