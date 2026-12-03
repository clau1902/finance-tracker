/**
 * Prompt caching for the assistant. Each question can take several round trips
 * to the model (one per lookup), and every round trip sends the instructions, the
 * tool list and the whole conversation again. Marking where the unchanged part
 * ends lets Anthropic keep it and charge much less to read it back.
 *
 * Two markers are used: one after the instructions (which also covers the tool
 * list, which comes first), and one on the newest message, so the growing
 * conversation and lookup results are reused on the next round trip.
 */
import type { ModelMessage, SystemModelMessage } from "ai";

const EPHEMERAL = { anthropic: { cacheControl: { type: "ephemeral" as const } } };

export function cachedSystem(text: string): SystemModelMessage {
  return { role: "system", content: text, providerOptions: EPHEMERAL };
}

/** A copy of the messages with the cache marker on the last one. The input is not changed. */
export function withCacheBreakpoint(messages: ModelMessage[]): ModelMessage[] {
  if (messages.length === 0) return messages;
  const last = messages[messages.length - 1];
  return [...messages.slice(0, -1), { ...last, providerOptions: { ...last.providerOptions, ...EPHEMERAL } } as ModelMessage];
}
