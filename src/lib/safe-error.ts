/**
 * Turns an error into a line that is safe to write to the server log.
 *
 * Errors from the libraries used here carry users' data: a failed database query
 * includes the values it ran with, and a failed AI request includes the whole
 * conversation and the figures looked up for it. Never pass a caught error to
 * console.* directly; pass safeError(err). It keeps what is needed to debug (the
 * kind of error, the query text with placeholders, error codes, where in the code)
 * and leaves the values out.
 */

const MAX_MESSAGE = 300;
const MAX_QUERY = 600;
const MAX_FRAMES = 8;
const MAX_CAUSE_DEPTH = 2;

type Fields = Record<string, unknown>;

/** Removes values that tend to appear inside error messages. */
export function scrubMessage(message: string): string {
  let text = message
    // Anything after these labels is data: drop it.
    .replace(/\bparams:[\s\S]*$/i, "params: [removed]")
    .replace(/\bValue:[\s\S]*$/, "Value: [removed]")
    // "Key (email)=(someone@example.com) already exists"
    .replace(/\)=\([^)]*\)/g, ")=([value])")
    // `invalid input syntax for type integer: "abc"` and JSON parser snippets
    .replace(/:\s*"[^"]*"/g, ': "[value]"')
    .replace(/"[^"]*"(?=(\.\.\.)? is not valid JSON)/g, '"[value]"')
    .replace(/[^\s@<>"'(),;]+@[^\s@<>"'(),;]+\.[A-Za-z]{2,}/g, "[email]")
    // Long strings of letters and digits are keys or tokens.
    .replace(/(?=[A-Za-z0-9_.\-]*\d)[A-Za-z0-9_.\-]{24,}/g, "[token]");
  if (text.length > MAX_MESSAGE) text = `${text.slice(0, MAX_MESSAGE)}...`;
  return text;
}

/** Only the "at ..." lines of a stack: the first lines repeat the message. */
function frames(err: Error): string {
  const lines = (err.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l));
  return lines.slice(0, MAX_FRAMES).join("\n");
}

function describe(err: unknown, depth: number): string {
  if (!(err instanceof Error)) {
    return typeof err === "string" ? scrubMessage(err) : `non-error value thrown (${typeof err})`;
  }
  const e = err as Error & Fields;
  const details = (["code", "constraint", "table", "column", "statusCode"] as const)
    .filter((k) => typeof e[k] === "string" || typeof e[k] === "number")
    .map((k) => `${k}=${String(e[k])}`);

  let summary: string;
  if (typeof e.query === "string" && "params" in e) {
    // A failed database query: the text has placeholders, the values are in `params`.
    summary = `Database query failed: ${e.query.slice(0, MAX_QUERY)}`;
  } else if ("requestBodyValues" in e) {
    // A failed AI request: report where and why, never what was sent or answered.
    summary = `${e.name}: ${scrubMessage(e.message)} (${String(e.url ?? "unknown address")})`;
  } else {
    summary = `${e.name}: ${scrubMessage(e.message)}`;
  }
  if (details.length > 0) summary += ` [${details.join(" ")}]`;

  if (e.cause !== undefined && depth < MAX_CAUSE_DEPTH) summary += ` | cause: ${describe(e.cause, depth + 1)}`;
  return summary;
}

export function safeError(err: unknown): string {
  const summary = describe(err, 0);
  const where = err instanceof Error ? frames(err) : "";
  return where ? `${summary}\n${where}` : summary;
}
