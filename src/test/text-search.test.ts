// @vitest-environment node
import { describe, it, expect } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { transactions } from "@/lib/schema";
import { containsText, foldAccents } from "@/lib/text-search";

describe("foldAccents", () => {
  it("lowers capitals and removes Spanish and common European accents", () => {
    expect(foldAccents("CAFÉ Año Pingüino À LA CARTE Çedilla")).toBe("cafe ano pinguino a la carte cedilla");
  });
  it("leaves other characters alone", () => {
    expect(foldAccents("50% off_ 東京 ß")).toBe("50% off_ 東京 ß");
  });
});

describe("containsText", () => {
  const q = (term: string) => new PgDialect().sqlToQuery(containsText(transactions.description, term));

  it("compares folded text on both sides, passing the term as a parameter", () => {
    const { sql, params } = q("Café");
    expect(sql).toMatch(/^translate\(lower\("transactions"\."description"\), 'áàâäãåÁÀÂÄÃÅéèêëÉÈÊËíìîïÍÌÎÏóòôöõÓÒÔÖÕúùûüÚÙÛÜçÇñÑ', 'aaaaaaaaaaaaeeeeeeeeiiiiiiiioooooooooouuuuuuuuccnn'\) like \$1$/);
    expect(params).toEqual(["%cafe%"]);
  });

  it("matches wildcards literally and cannot be used to inject SQL", () => {
    expect(q("50%_x").params).toEqual(["%50\\%\\_x%"]);
    const evil = q("'; drop table users; --");
    expect(evil.sql).not.toContain("drop table");
    expect(evil.params).toEqual(["%'; drop table users; --%"]);
  });
});
