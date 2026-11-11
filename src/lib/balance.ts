export type TransactionType = "income" | "expense" | "transfer";

/**
 * Signed effect a transaction has on its account's balance:
 * income adds, expense subtracts, transfers don't move the balance.
 */
export function balanceEffect(type: TransactionType, amount: number | string): number {
  const value = typeof amount === "number" ? amount : parseFloat(amount);
  if (type === "income") return value;
  if (type === "expense") return -value;
  return 0;
}
