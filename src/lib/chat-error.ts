export const MAX_QUESTION_CHARS = 2_000;
export const QUESTION_TOO_LONG = `A question can be at most ${MAX_QUESTION_CHARS} characters`;

/** What the user sees when the assistant fails. Provider errors (bad key, outage, quota) stay in the server log. */
export const ASSISTANT_UNAVAILABLE = "The assistant is unavailable right now. Please try again later.";

/** What the chat route says when the user has not turned the assistant on. */
export const ASSISTANT_OFF = "The assistant is turned off. Turn it on to use it.";

/**
 * Turns whatever the chat request failed with into a message that is safe and
 * useful to show. The chat route's own JSON errors are recognised; everything
 * else (including raw errors from the AI provider) becomes a generic message.
 */
export function friendlyChatError(message: string | undefined): string {
  if (!message) return ASSISTANT_UNAVAILABLE;
  if (message === ASSISTANT_UNAVAILABLE || message === ASSISTANT_OFF) return message;
  let detail: unknown;
  try {
    detail = (JSON.parse(message) as { error?: unknown }).error;
  } catch {
    return ASSISTANT_UNAVAILABLE;
  }
  if (typeof detail === "string") {
    if (/^You have asked the assistant \d+ questions in the last 24 hours, the most allowed\. Please try again later\.$/.test(detail)) {
      return "You’ve reached your assistant limit for the last 24 hours. Please try again later.";
    }
    if (detail.startsWith("Too many requests")) return "You're sending messages too quickly. Wait a moment and try again.";
    if (detail === QUESTION_TOO_LONG) return QUESTION_TOO_LONG;
    if (detail === ASSISTANT_OFF) return ASSISTANT_OFF;
    if (detail === "Unauthorized") return "Your session has expired. Please sign in again.";
  }
  return ASSISTANT_UNAVAILABLE;
}
