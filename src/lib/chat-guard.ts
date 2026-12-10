/**
 * Guardrails around the AI assistant, on the server, so they hold whatever the
 * browser sends and whatever the model is told.
 *
 * - The conversation comes from the browser, so it is rebuilt from the parts the
 *   chat really uses: no "system" messages (which would replace the app's rules),
 *   no files, no unknown part types, and sizes kept within limits.
 * - What the lookups return goes to an outside service. Fields that must never be
 *   sent are removed from every result (a last line of defence if a lookup ever
 *   selects too much). The model then gets a cleaned copy: free text, which banks,
 *   payment senders and users write, loses hidden characters and fake line breaks,
 *   is shortened, and other people's bank details (account and card numbers, email
 *   addresses, phone numbers) are blanked out. The app itself keeps the exact text,
 *   because Confirm needs it to find the same merchant again.
 * - A lookup that fails tells the model only that it failed, never the database error.
 * - A question can run a limited number of lookups.
 */
import { MAX_QUESTION_CHARS, QUESTION_TOO_LONG } from "@/lib/chat-error";
import type { UIMessage } from "ai";
import { safeError } from "@/lib/safe-error";

/** More than this is not a real conversation from the app, and is refused. */
export const MAX_MESSAGES_ACCEPTED = 200;
/** Only the most recent messages are sent on, within these limits. */
export const MAX_MESSAGES_SENT = 30;
export const MAX_CONVERSATION_CHARS = 120_000;

const MAX_ASSISTANT_TEXT_CHARS = 8_000;

type Part = UIMessage["parts"][number];
export type CleanResult = { messages: UIMessage[] } | { error: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Checks and rebuilds the conversation sent by the browser. Returns an error for
 * anything the app itself would never send; otherwise the most recent messages that
 * fit the limits, starting with a question from the user.
 */
export function cleanConversation(raw: unknown, toolNames: string[]): CleanResult {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_MESSAGES_ACCEPTED) {
    return { error: `messages must be a non-empty array of at most ${MAX_MESSAGES_ACCEPTED}` };
  }
  const knownTools = new Set(toolNames.map((n) => `tool-${n}`));
  const messages: UIMessage[] = [];

  for (const [index, m] of raw.entries()) {
    if (!isRecord(m) || !Array.isArray(m.parts)) return { error: "Each message needs a role and parts" };
    // "system" is dropped: the app's own rules are the only system message.
    if (m.role !== "user" && m.role !== "assistant") continue;
    const parts: Part[] = [];
    let questionLength = 0;
    for (const p of m.parts) {
      if (!isRecord(p) || typeof p.type !== "string") continue;
      if (p.type === "text" && typeof p.text === "string") {
        const limit = m.role === "user" ? MAX_QUESTION_CHARS : MAX_ASSISTANT_TEXT_CHARS;
        if (m.role === "user") questionLength += p.text.length;
        if (questionLength > limit) {
          if (index < raw.length - 1) {
            parts.length = 0;
            break;
          }
          return { error: QUESTION_TOO_LONG };
        }
        parts.push({ type: "text", text: p.text.slice(0, limit) });
      } else if (m.role === "assistant" && (p.type === "step-start" || knownTools.has(p.type))) {
        // Earlier lookups, so the model remembers them. Only this app's lookups are kept.
        parts.push(p as Part);
      }
      // Anything else (files, reasoning, sources, custom data) is left out.
    }
    if (parts.length > 0) messages.push({ id: typeof m.id === "string" ? m.id.slice(0, 100) : "", role: m.role, parts });
  }

  const last = messages[messages.length - 1];
  if (!last || last.role !== "user") return { error: "The last message must be a question from the user" };

  // Keep the most recent messages that fit, and start with a question from the user.
  const kept: UIMessage[] = [];
  let size = 2; // JSON array brackets
  for (let i = messages.length - 1; i >= 0 && kept.length < MAX_MESSAGES_SENT; i--) {
    const length = JSON.stringify(messages[i]).length;
    if (size + length > MAX_CONVERSATION_CHARS) {
      if (!kept.length) return { error: "Question exceeds the conversation size limit" };
      break;
    }
    kept.unshift(messages[i]);
    size += length + 1;
  }
  while (kept.length > 1 && kept[0].role !== "user") kept.shift();
  return { messages: kept };
}

/** Never sent to the AI service, whatever a lookup returns. */
const FORBIDDEN_KEY = /password|email|token|secret|^external/i;
/** Free text written by banks, payment senders or users: kept short. */
const FREE_TEXT_KEYS = new Set([
  "description", "merchant", "name", "label", "notes", "category", "categoryName", "account", "accountName",
]);
const FREE_TEXT_CHARS = 120;
const OTHER_TEXT_CHARS = 1_000;
// Control characters, zero-width characters and text-direction overrides, which can hide text or disguise it.
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

/**
 * Other people's details that turn up in descriptions (transfers, Bizum, refunds). The model
 * never needs them to answer. Order matters: account numbers before card numbers.
 */
const REDACTIONS: [RegExp, string | ((match: string) => string)][] = [
  [/(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  // Account numbers (IBAN), written together or in groups of four.
  [/\b[A-Z]{2}\d{2}(?:[A-Z0-9]{11,30}|(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,4})?)\b/gi, "[account number]"],
  [/\b(?:\d[ -]?){12,18}\d\b/g, (m) => `[card ending ${m.replace(/\D/g, "").slice(-4)}]`],
  [/\+\d[\d ()-]{7,}\d/g, "[phone]"],
  [/\b[6789](?:[ .-]?\d){8}\b/g, "[phone]"],
  [/\b0(?:[ .-]?\d){10}\b/g, "[phone]"],
  [/(?<!\d)(?:\([2-9]\d{2}\)|\b[2-9]\d{2})[ .-]?[2-9]\d{2}[ .-]?\d{4}\b/g, "[phone]"],
];

function cleanText(value: string, max: number): string {
  // Omit oversized fields whole so truncation cannot expose part of an identifier.
  if (value.length > 4096) return "[long text omitted]";
  let text = value.replace(HIDDEN, "").replace(/\s+/g, " ").trim();
  for (const [pattern, replacement] of REDACTIONS) text = text.replace(pattern, replacement as string);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** The same value without fields that must never leave the server (at any depth). Text is untouched. */
export function removeForbidden(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(removeForbidden);
  if (isRecord(value) && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (!FORBIDDEN_KEY.test(k)) out[k] = removeForbidden(v);
    return out;
  }
  return value;
}

/** The copy of a lookup's result that the model sees (see the top of this file). */
export function cleanToolOutput(value: unknown, key = ""): unknown {
  if (typeof value === "string") return cleanText(value, FREE_TEXT_KEYS.has(key) ? FREE_TEXT_CHARS : OTHER_TEXT_CHARS);
  if (Array.isArray(value)) return value.map((v) => cleanToolOutput(v, key));
  if (value instanceof Date) return value;
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (!FORBIDDEN_KEY.test(k)) out[k] = cleanToolOutput(v, k);
    }
    return out;
  }
  return value;
}

/** Enough for a few rounds of lookups; a model stuck in a loop stops here. */
export const MAX_LOOKUPS_PER_QUESTION = 12;
const LOOKUP_FAILED = "This lookup failed. Tell the user to try again later.";

/**
 * Wraps every lookup: forbidden fields removed, failures and the per-question limit turned
 * into a plain message, and the model given the cleaned copy (also for earlier lookups that
 * the browser sends back, when these tools are passed to convertToModelMessages).
 * Make a new set for each question, because the limit counts per set.
 */
export function guardTools<T extends Record<string, { execute?: unknown }>>(
  tools: T,
  { maxCalls = MAX_LOOKUPS_PER_QUESTION }: { maxCalls?: number } = {}
): T {
  let calls = 0;
  const guarded: Record<string, unknown> = {};
  for (const [name, t] of Object.entries(tools)) {
    const execute = t.execute as ((...args: unknown[]) => Promise<unknown>) | undefined;
    if (!execute) {
      guarded[name] = t;
      continue;
    }
    guarded[name] = {
      ...t,
      execute: async (...args: unknown[]) => {
        if (++calls > maxCalls) return { error: "Too many lookups for one question. Answer with what you already have." };
        try {
          return removeForbidden(await execute(...args));
        } catch (err) {
          console.error(`[chat] Lookup ${name} failed:`, safeError(err));
          return { error: LOOKUP_FAILED };
        }
      },
      toModelOutput: ({ output }: { output: unknown }) => ({ type: "json", value: cleanToolOutput(output) }),
    };
  }
  return guarded as T;
}

/** Questions a user can ask in 24 hours. Set AI_DAILY_QUESTION_LIMIT to change it. */
export function dailyQuestionLimit(): number {
  const n = Number.parseInt(process.env.AI_DAILY_QUESTION_LIMIT ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 50;
}
