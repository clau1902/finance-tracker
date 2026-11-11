/**
 * Rule-based categorization of bank transactions.
 *
 * Returns the NAME of one of the default categories (see /api/register);
 * the caller maps it to the user's own category and falls back to
 * "Uncategorized" when the user doesn't have it. Order of precedence:
 *   1. the user's remembered merchant rules (handled by the caller)
 *   2. keyword rules below (specific merchants)
 *   3. the bank's own classification, when the provider supplies one
 */

export type Direction = "income" | "expense";

export interface CategorizeInput {
  description: string;
  merchantName?: string | null;
  /** TrueLayer `transaction_classification`, e.g. ["Entertainment", "Cinema"]. */
  classification?: string[] | null;
  direction: Direction;
}

type Rule = [category: string, pattern: RegExp];

// First match wins, so more specific rules go before broader ones
// (e.g. "uber eats" before "uber", "prime video" before "amazon").
const EXPENSE_RULES: Rule[] = [
  ["Subscriptions", /netflix|spotify|hbo|disney\s*\+?|disneyplus|prime\s*video|youtube\s*(premium|music)|apple\.com\/bill|icloud|dropbox|patreon|openai|chatgpt|github|adobe|audible|dazn/],
  ["Dining Out", /uber\s*eats|glovo|just\s*eat|deliveroo|restaurante?|restaurant|cafeter|caf[eé]\b|starbucks|mcdonald|burger\s*king|kfc|telepizza|domino|pizz|taberna|\bbar\b|panader|bakery|foodinn|100\s*montaditos|five\s*guys/],
  ["Groceries", /mercadona|carrefour|\blidl\b|\baldi\b|\bdia\s*(%|supermercado|market)?\b|alcampo|eroski|consum\b|supermerc|supercor|hipercor|bonpreu|condis|tesco|sainsbury|waitrose|asda|morrisons|co-?op\b|whole\s*foods/],
  ["Transport", /\buber\b|cabify|\bbolt\b|renfe|\bmetro\b|\bemt\b|\btaxi\b|gasolin|repsol|cepsa|\bshell\b|\bbp\b|petrol|parking|ryanair|vueling|iberia|easyjet|\btfl\b|trainline|blablacar|peaje|autopista|\bavis\b|hertz/],
  ["Utilities", /iberdrola|endesa|naturgy|vodafone|movistar|\borange\b|\bdigi\b|telef[oó]nica|yoigo|pepephone|canal\s*de\s*isabel|aguas?\b|electric|british\s*gas|octopus\s*energy|virgin\s*media|\bbt\s*group/],
  ["Healthcare", /farmacia|pharmacy|cl[ií]nica|hospital|dentist|sanitas|adeslas|\bboots\b|[oó]ptica|fisioterap|veterinari/],
  ["Entertainment", /cinema|\bcine\b|yelmo|cinesa|teatro|ticketmaster|steam(powered|games)?|playstation|nintendo|xbox|entradas|eventbrite/],
  ["Rent", /alquiler|\brent\b|landlord|arrendamiento|inmobiliaria/],
  ["Shopping", /amazon|amzn|zara\b|h&m|primark|el\s*corte\s*ingl[eé]s|ikea|aliexpress|zalando|decathlon|mediamarkt|pc\s*componentes|fnac|leroy\s*merlin|shein|asos/],
];

const INCOME_RULES: Rule[] = [
  ["Salary", /n[oó]mina|payroll|salary|wages|sueldo|salario/],
  ["Freelance", /freelance|factura|invoice|honorarios/],
  ["Investments", /dividend|dividendo|inter[eé]s(es)?\b|interest|rendimiento/],
];

// Broad fallback for the bank's own labels (matched against the joined classification).
const EXPENSE_CLASSIFICATION: Rule[] = [
  ["Groceries", /grocer|supermarket/],
  ["Dining Out", /restaurant|dining|food|coffee|takeaway|fast food/],
  ["Transport", /transport|travel|fuel|taxi|parking|auto|car\b/],
  ["Entertainment", /entertain|movies|music|games|leisure|sport/],
  ["Utilities", /utilit|bills?\b|telecom|phone|internet|energy|insurance/],
  ["Healthcare", /health|medical|pharmac|fitness|dental/],
  ["Subscriptions", /subscription/],
  ["Rent", /rent|mortgage|housing/],
  ["Shopping", /shop|retail|clothing|electronics|home\s*&?\s*garden/],
];

const INCOME_CLASSIFICATION: Rule[] = [
  ["Salary", /salary|payroll|wage|income/],
  ["Investments", /interest|dividend|invest/],
];

function firstMatch(rules: Rule[], text: string): string | null {
  for (const [category, pattern] of rules) {
    if (pattern.test(text)) return category;
  }
  return null;
}

/** Suggests a default category name, or null when nothing matches. */
export function suggestCategory(input: CategorizeInput): string | null {
  const text = `${input.merchantName ?? ""} ${input.description}`.toLowerCase();
  const isIncome = input.direction === "income";

  const byKeyword = firstMatch(isIncome ? INCOME_RULES : EXPENSE_RULES, text);
  if (byKeyword) return byKeyword;

  const classification = (input.classification ?? []).join(" ").toLowerCase();
  if (!classification) return null;
  return firstMatch(isIncome ? INCOME_CLASSIFICATION : EXPENSE_CLASSIFICATION, classification);
}

const TRANSFER_PATTERN =
  /\b(transfer|tfr|trf|mov(ement)?|between accounts?|own account|internal)\b/;

/** Heuristic for transfers between the user's own accounts. */
export function looksLikeTransfer(description: string): boolean {
  return TRANSFER_PATTERN.test(description.toLowerCase());
}

// Generic words banks put in front of the merchant; they say nothing about who was paid.
const NOISE_WORDS = new Set([
  "pago", "compra", "card", "payment", "purchase", "tarjeta", "pos", "recibo",
  "visa", "mastercard", "contactless", "online", "the", "con", "por", "del",
]);

/**
 * Key identifying a merchant, so a correction made on one transaction can be
 * applied to the same merchant's other transactions. Pass the label stored on
 * the transaction (the bank's merchant name when it had one, else the
 * description) so imports and later user corrections always agree.
 *
 * Card numbers, digits, punctuation, accents, case and generic prefixes
 * ("PAGO TARJETA") are ignored; the first two meaningful words are kept.
 * This favours precision over recall on purpose: "UBER EATS" and "UBER TRIP"
 * get different keys, and the same chain in two cities may too, so a
 * correction never silently re-files an unrelated merchant.
 */
export function merchantKey(label: string): string {
  return label
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents
    .replace(/[^a-z\s]/g, " ") // drop digits, card numbers, punctuation
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !NOISE_WORDS.has(w))
    .slice(0, 2)
    .join(" ");
}
