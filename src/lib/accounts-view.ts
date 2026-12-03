/**
 * What the accounts page works out from the accounts it lists: the colour and name of each
 * type, and net worth. No React here.
 */

export interface Account {
  id: number;
  name: string;
  type: "checking" | "savings" | "credit" | "investment";
  balance: string;
  currency: string;
  color: string;
  createdAt: string;
  externalAccountId?: string | null;
  retired: boolean;
}

export const accountColors: Record<string, string> = {
  checking: "#0d9488",
  savings: "#0891b2",
  credit: "#dc2626",
  investment: "#059669",
};

export const accountTypeLabels: Record<string, string> = {
  checking: "Checking",
  savings: "Savings",
  credit: "Credit Card",
  investment: "Investment",
};

export interface NetWorth {
  currencies: string[];
  multipleCurrencies: boolean;
  /** Assets (balances of 0 or more), liabilities (negative balances) and their sum, per currency. */
  byCurrency: Record<string, { assets: number; liabilities: number; net: number }>;
  /** The currency of most accounts: the one shown on its own when there is only one. */
  primaryCurrency: string;
  assets: number;
  liabilities: number;
  net: number;
}

export function computeNetWorth(activeAccounts: Account[]): NetWorth {
  const currencies = [...new Set(activeAccounts.map((a) => a.currency))];

  const byCurrency: NetWorth["byCurrency"] = {};
  for (const cur of currencies) {
    const accs = activeAccounts.filter((a) => a.currency === cur);
    const assets = accs.filter((a) => parseFloat(a.balance) >= 0).reduce((s, a) => s + parseFloat(a.balance), 0);
    const liabilities = accs.filter((a) => parseFloat(a.balance) < 0).reduce((s, a) => s + parseFloat(a.balance), 0);
    byCurrency[cur] = { assets, liabilities, net: assets + liabilities };
  }

  const primaryCurrency = currencies.reduce((a, b) =>
    activeAccounts.filter((x) => x.currency === a).length >= activeAccounts.filter((x) => x.currency === b).length ? a : b
  , currencies[0] ?? "USD");

  return {
    currencies,
    multipleCurrencies: currencies.length > 1,
    byCurrency,
    primaryCurrency,
    assets: byCurrency[primaryCurrency]?.assets ?? 0,
    liabilities: byCurrency[primaryCurrency]?.liabilities ?? 0,
    net: byCurrency[primaryCurrency]?.net ?? 0,
  };
}
