export const FREE_TEXT_CHARS = 120;
// Control characters, zero-width characters and text-direction overrides, which can hide text or disguise it.
export const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

/**
 * Other people's details that turn up in descriptions (transfers, Bizum, refunds). The model
 * never needs them to answer. Order matters: account numbers before card numbers.
 */
export const REDACTIONS: [RegExp, string][] = [
  [/(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  // Account numbers (IBAN), written together or in groups of four.
  [/\b[A-Z]{2}\d{2}(?:[A-Z0-9]{11,30}|(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,4})?)\b/gi, "[account number]"],
  [/\b(?:\d[ -]?){9,15}(\d)[ -]?(\d)[ -]?(\d)[ -]?(\d)\b/g, "[card ending $1$2$3$4]"],
  [/\+\d[\d ()-]{7,}\d/g, "[phone]"],
  [/\b[6789](?:[ .-]?\d){8}\b/g, "[phone]"],
  [/\b0(?:[ .-]?\d){10}\b/g, "[phone]"],
  [/(?<!\d)(?:\([2-9]\d{2}\)|\b[2-9]\d{2})[ .-]?[2-9]\d{2}[ .-]?\d{4}\b/g, "[phone]"],
];

export function cleanText(value: string, max: number): string {
  // Omit oversized fields whole so truncation cannot expose part of an identifier.
  if (value.length > 4096) return "[long text omitted]";
  let text = value.replace(HIDDEN, "").replace(/\s+/g, " ").trim();
  for (const [pattern, replacement] of REDACTIONS) text = text.replace(pattern, replacement);
  if (text.length <= max) return text;
  const characters = [...text];
  return characters.length > max ? characters.slice(0, max - 1).join("") + "…" : text;
}

/** A lookup may receive the user's original name or the label shown in chat. */
export function matchesChatName(stored: string, requested: string): boolean {
  const wanted = requested.trim().toLowerCase();
  return stored.trim().toLowerCase() === wanted || cleanText(stored, FREE_TEXT_CHARS).toLowerCase() === wanted;
}
