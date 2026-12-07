/**
 * Guardrails around the AI assistant, on the server, so they hold whatever the
 * browser sends and whatever the model is told.
 *
 * - The conversation comes from the browser, so it is rebuilt from the parts the
 *   chat really uses: no "system" messages (which would replace the app's rules),
 *   no files, no unknown part types, and sizes kept within limits.
 * - What the lookups return goes to an outside service. Before it leaves, fields
 *   that must never be sent are removed (a last line of defence if a lookup ever
 *   selects too much), and free text, which banks, payment senders and users write,
 *   is cleaned of hidden characters and fake line breaks and shortened.
 */
import type { UIMessage } from "ai";

/** More than this is not a real conversation from the app, and is refused. */
export const MAX_MESSAGES_ACCEPTED = 200;
/** Only the most recent messages are sent on, within these limits. */
export const MAX_MESSAGES_SENT = 30;
export const MAX_CONVERSATION_CHARS = 120_000;
/** One question from the user. */
export const MAX_QUESTION_CHARS = 2_000;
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

  for (const m of raw) {
    if (!isRecord(m) || !Array.isArray(m.parts)) return { error: "Each message needs a role and parts" };
    // "system" is dropped: the app's own rules are the only system message.
    if (m.role !== "user" && m.role !== "assistant") continue;
    const parts: Part[] = [];
    for (const p of m.parts) {
      if (!isRecord(p) || typeof p.type !== "string") continue;
      if (p.type === "text" && typeof p.text === "string") {
        const limit = m.role === "user" ? MAX_QUESTION_CHARS : MAX_ASSISTANT_TEXT_CHARS;
        if (m.role === "user" && p.text.length > limit) {
          return { error: `A question can be at most ${MAX_QUESTION_CHARS} characters` };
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
  let size = 0;
  for (let i = messages.length - 1; i >= 0 && kept.length < MAX_MESSAGES_SENT; i--) {
    const length = JSON.stringify(messages[i]).length;
    if (size + length > MAX_CONVERSATION_CHARS && kept.length > 0) break;
    kept.unshift(messages[i]);
    size += length;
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

function cleanText(value: string, max: number): string {
  const text = value.replace(HIDDEN, "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** A copy of a lookup's result that is safe to send to the AI service (see the top of this file). */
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

/** Runs every lookup's result through cleanToolOutput. */
export function guardTools<T extends Record<string, { execute?: unknown }>>(tools: T): T {
  const guarded: Record<string, unknown> = {};
  for (const [name, t] of Object.entries(tools)) {
    const execute = t.execute as ((...args: unknown[]) => Promise<unknown>) | undefined;
    guarded[name] = execute ? { ...t, execute: async (...args: unknown[]) => cleanToolOutput(await execute(...args)) } : t;
  }
  return guarded as T;
}

/** Questions a user can ask in 24 hours. Set AI_DAILY_QUESTION_LIMIT to change it. */
export function dailyQuestionLimit(): number {
  const n = Number.parseInt(process.env.AI_DAILY_QUESTION_LIMIT ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 50;
}
