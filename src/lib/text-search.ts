/**
 * Search text without caring about capitals or accents, so "cafe" finds "CAFÉ LUNA"
 * and "ano" finds "AÑO". Done with Postgres's built-in translate(), so no database
 * extension is needed. The same letter table folds the search term in JavaScript, so
 * both sides always agree.
 */
import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import { escapeLike } from "@/lib/params";

const GROUPS: [plain: string, accented: string][] = [
  ["a", "áàâäãå"],
  ["e", "éèêë"],
  ["i", "íìîï"],
  ["o", "óòôöõ"],
  ["u", "úùûü"],
  ["c", "ç"],
  ["n", "ñ"],
];
// Capital accented letters are listed too, so the result does not depend on how the database lowercases them.
const accentedLetters = (g: [string, string]) => g[1] + g[1].toUpperCase();
const FROM = GROUPS.map(accentedLetters).join("");
const TO = GROUPS.map((g) => g[0].repeat(accentedLetters(g).length)).join("");
const MAP = new Map([...FROM].map((ch, i) => [ch, TO[i]]));

/** Lower case, with the accents above removed. */
export function foldAccents(value: string): string {
  return [...value.toLowerCase()].map((ch) => MAP.get(ch) ?? ch).join("");
}

/** `column` contains `term`, ignoring capitals and accents. The term is matched literally (no wildcards). */
export function containsText(column: AnyColumn | SQL, term: string): SQL {
  const pattern = `%${escapeLike(foldAccents(term))}%`;
  // FROM and TO are constants defined above, never user input.
  return sql`translate(lower(${column}), ${sql.raw(`'${FROM}'`)}, ${sql.raw(`'${TO}'`)}) like ${pattern}`;
}

/** Both operands use ICU's root locale, even on databases initialized with LC_CTYPE=C. */
export function chatContainsText(value: SQL, term: string): SQL {
  const fold = (text: SQL) => sql`translate(lower((${text}) collate pg_catalog."und-x-icu"), ${sql.raw(`'${FROM}'`)}, ${sql.raw(`'${TO}'`)})`;
  return sql`${fold(value)} like ${fold(sql`${"%" + escapeLike(term) + "%"}::text`)}`;
}
