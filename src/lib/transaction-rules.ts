/** The name of the catch-all category bank imports use; it is stored as an expense category. */
export const UNCATEGORIZED_NAME = "uncategorized";

/**
 * Whether a category may be used on a transaction of the given type. An income
 * category belongs on income, an expense category on expenses; transfers may
 * use any category. "Uncategorized" is allowed everywhere because bank imports
 * put it on income as well as expenses.
 */
export function categoryFitsType(
  category: { type: string; name: string },
  transactionType: "income" | "expense" | "transfer"
): boolean {
  if (transactionType === "transfer") return true;
  if (category.name.toLowerCase() === UNCATEGORIZED_NAME) return true;
  return category.type === transactionType;
}

const withArticle = (word: string) => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;

/** User-facing explanation for a category that does not fit the transaction type. */
export function categoryMismatchMessage(
  category: { type: string; name: string },
  transactionType: "income" | "expense" | "transfer"
): string {
  return `"${category.name}" is ${withArticle(category.type)} category and cannot be used on ${withArticle(transactionType)} transaction`;
}
