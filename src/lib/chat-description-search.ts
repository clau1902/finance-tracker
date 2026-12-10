import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import { FREE_TEXT_CHARS, HIDDEN, REDACTIONS } from "@/lib/chat-label";
import { BANK_REFERENCE } from "@/lib/recurring";
import { chatContainsText } from "@/lib/text-search";

// PostgreSQL's C collation keeps word boundaries and character classes ASCII,
// as in the JS regexes. Spell out ECMAScript whitespace for both label forms.
const spaces = "[\\u0009-\\u000d \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+";

function replace(value: SQL, pattern: RegExp, replacement: string): SQL {
  // PostgreSQL text cannot contain NUL; its word-boundary escape is \\y.
  const source = pattern.source.replaceAll("\\u0000", "\\u0001").replaceAll("\\b", "\\y");
  const sub = replacement.replace(/\$(\d)/g, "\\$1");
  return sql`regexp_replace(${value} collate "C", ${source}, ${sub}, ${pattern.flags})`;
}

function compact(value: SQL): SQL {
  return sql`btrim(regexp_replace(${value}, ${spaces}, ' ', 'g'))`;
}

// Use the same ordered redactions as cleanText, before truncating to the display limit.
function cleaned(label: SQL): SQL {
  let value = compact(replace(label, HIDDEN, ""));
  for (const [pattern, replacement] of REDACTIONS) value = replace(value, pattern, replacement);
  // JS length counts astral characters twice. Check the extra UTF-16 units
  // only when the code-point count alone cannot decide the 4096-unit limit.
  const astral = "[^\\U00010000-\\U0010ffff]";
  return sql`(case when (case when char_length(${label}) between 2049 and 4096
    then char_length(${label}) + char_length(regexp_replace(${label} collate "C", ${astral}, '', 'g'))
    else char_length(${label}) end) > 4096 then '[long text omitted]'
    else (select case when char_length(v) > ${FREE_TEXT_CHARS} then left(v, ${FREE_TEXT_CHARS - 1}) || '…' else v end
          from (values (${value})) as redacted(v)) end) collate "default"`;
}

export function matchesChatDescription(column: AnyColumn, term: string): SQL {
  const raw = sql`${column}`;
  const merchant = sql`coalesce(nullif(${compact(replace(raw, BANK_REFERENCE, " "))}, ''), ${compact(raw)})`;
  return sql`case when ${chatContainsText(raw, term)} then true
    when ${chatContainsText(cleaned(raw), term)} then true
    else
      (select ${chatContainsText(cleaned(sql`merchant_label`), term)}
       from (values (${merchant})) as merchant(merchant_label))
    end`;
}
