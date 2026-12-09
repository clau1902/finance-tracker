import { merchantKey } from "@/lib/categorize";
import { cleanToolOutput } from "@/lib/chat-guard";

export function displayedMerchantKey(description: string): string {
  return merchantKey(String(cleanToolOutput(description, "description")));
}

export class AmbiguousMerchantError extends Error {
  constructor() {
    super("These expenses cannot be separated by merchant. Choose the transactions in the app.");
  }
}
