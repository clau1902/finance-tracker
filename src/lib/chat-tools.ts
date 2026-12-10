/**
 * What the AI assistant can look up. All tools only read, and each is bound to
 * the signed-in user: the model cannot ask for anyone else's data.
 */
import { tool } from "ai";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts } from "@/lib/schema";
import { getBudgetsWithSpent } from "@/lib/budget-spend";
import { getUserCurrency } from "@/lib/user-currency";
import { getSpendingInsights } from "@/lib/spending-insights-data";
import { getSafeToSpend } from "@/lib/safe-to-spend-data";
import { changeSchema, proposeChanges } from "@/lib/chat-proposals";
import { guardTools } from "@/lib/chat-guard";
import {
  findTransactions,
  getDataCoverage,
  getMonthComparison,
  getSpendingTotal,
  getUpcomingBills,
} from "@/lib/chat-queries";

const month = z.number().int().min(1).max(12).describe("Month number 1–12");
const year = z.number().int().min(2000).max(2100).describe("Year, e.g. 2026");
const search = z.string().max(100).optional().describe("Text to find in the transaction description, e.g. a shop name");
const combineMatchingCategories = z.boolean().optional().describe("Set true only when the user explicitly asks to combine categories with matching names.");
const category = z.string().max(100).optional().describe('Category name, e.g. "Groceries" or "Uncategorized"');
const fromDate = z.string().max(40).optional().describe("Start date, ISO format e.g. 2026-03-01");
const toDate = z.string().max(40).optional().describe("End date (included), ISO format e.g. 2026-03-31");

export function chatTools(userId: number, now: Date) {
  // Every result is cleaned before it is sent to the AI service (see chat-guard.ts).
  return guardTools({
    getSpendingInsights: tool({
      description:
        "Figures for suggesting where the user could spend less: average monthly spending per category over the last full months, whether each category is rising or falling, this month so far and where it is heading, recurring expenses (each with its category), categories over budget, and unfinished savings goals with how much per month they need. Everything is in the user's main currency. Use it for any question about cutting costs, saving more or reaching a goal. For \"what if I cancel X / spend 20% less on Y\" questions, pass those in `cuts`: the saving per month and year, and what it means for each goal, is then worked out for you.",
      inputSchema: z.object({
        cuts: z
          .array(
            z.discriminatedUnion("kind", [
              z.object({
                kind: z.literal("category"),
                category: z.string().max(100).describe("Category name"),
                percent: z.number().min(1).max(100).optional().describe("Spend this percent less"),
                amountPerMonth: z.number().positive().max(999_999_999).optional().describe("Or spend this much less each month"),
              }),
              z.object({ kind: z.literal("recurring"), name: z.string().max(100).describe("A recurring payment to cancel, as named in recurringExpenses") }),
            ])
          )
          .max(8)
          .optional(),
      }),
      execute: async ({ cuts }) => getSpendingInsights(userId, now, cuts),
    }),

    getSpendingTotal: tool({
      description:
        'Total, count, split by category, month-by-month figures and merchants for ALL transactions matching the filters, in the user\'s main currency. Use it for every "how much", "how many times" or "where does my money go" question: spending at a shop, in a category, over a year, or one month\'s income and expenses (for a month, set fromDate to its first day and toDate to its last; use type "both"). Leave the dates out to cover all history. Transfers between own accounts are not counted.',
      inputSchema: z.object({
        type: z.enum(["expense", "income", "both"]).default("expense"),
        search,
        category,
        combineMatchingCategories,
        fromDate,
        toDate,
      }),
      execute: async (input) => getSpendingTotal(userId, input),
    }),

    compareMonths: tool({
      description:
        'What changed in spending between two months, by category and by merchant, biggest change first. Use it for "why did I spend more (or less)" questions. A month still in progress is compared with the same first days of the other.',
      inputSchema: z.object({
        month,
        year,
        compareWithMonth: month.optional().describe("The other month; defaults to the month before"),
        compareWithYear: year.optional(),
      }),
      execute: async (input) => {
        const one = { month: input.month, year: input.year };
        const previous = input.month === 1 ? { month: 12, year: input.year - 1 } : { month: input.month - 1, year: input.year };
        const other = input.compareWithMonth
          ? { month: input.compareWithMonth, year: input.compareWithYear ?? input.year }
          : previous;
        return getMonthComparison(userId, one, other, now);
      },
    }),

    getSafeToSpend: tool({
      description:
        'How much of this month\'s budgets is still free to spend: left in total, per day and for the next 7 days, after setting aside recurring bills still due. Use it for "can I spend / can I afford" questions. It knows budgets and detected bills only, not account balances or income.',
      inputSchema: z.object({}),
      execute: async () => getSafeToSpend(userId, now),
    }),

    getUpcomingBills: tool({
      description:
        "Recurring payments (and recurring income) expected from today until a date, predicted from past transactions, plus ones that were expected but have not appeared. Defaults to the end of this month; at most about three months ahead.",
      inputSchema: z.object({
        untilDate: z.string().max(40).optional().describe("Last day to include, ISO format e.g. 2026-03-31"),
      }),
      execute: async ({ untilDate }) => getUpcomingBills(userId, untilDate, now),
    }),

    getDataCoverage: tool({
      description:
        "How complete and recent the user's data is: for each account whether it is linked to a bank and when it was last updated, whether a bank connection has ended, the earliest transaction on record, and how much recent spending has no category. Use it before answering about a long period or \"this year\", when an answer looks too low, or when the user asks whether the data is up to date.",
      inputSchema: z.object({}),
      execute: async () => getDataCoverage(userId, now),
    }),

    proposeChanges: tool({
      description:
        "Suggest changes for the user to confirm: file a merchant's uncategorized expenses under a category, set a budget for this month, or create a savings goal. You cannot make changes yourself. This only shows the user a card with a Confirm button, and nothing happens until they press it. Check the data first (getSpendingTotal with category Uncategorized to see merchants, getSpendingInsights for typical amounts, getAccounts for account names), and propose at most a few at a time.",
      inputSchema: z.object({ changes: z.array(changeSchema).min(1).max(8) }),
      execute: async ({ changes }) => proposeChanges(userId, changes, now),
    }),

    getAccounts: tool({
      description: "Get all the user's accounts with current balances and currencies",
      inputSchema: z.object({}),
      execute: async () => {
        const rows = await db
          .select()
          .from(accounts)
          .where(eq(accounts.userId, userId));
        return rows.map((a) => ({
          name: a.name,
          type: a.type,
          balance: parseFloat(String(a.balance)),
          currency: a.currency,
          connected: !!a.externalAccountId,
        }));
      },
    }),

    getTransactions: tool({
      description:
        "List individual transactions, newest first (at most 50). For seeing which transactions there were, not for totals.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).default(20).describe("Number of transactions to return"),
        type: z.enum(["income", "expense", "all"]).default("all").describe("Filter by type"),
        search,
        category,
        combineMatchingCategories,
        fromDate,
        toDate,
      }),
      execute: async ({ limit, ...filters }) => findTransactions(userId, filters, limit),
    }),

    getBudgetStatus: tool({
      description: "Get the user's budgets and how much has been spent against each",
      inputSchema: z.object({ month, year }),
      execute: async ({ month, year }) => {
        const rows = await getBudgetsWithSpent(userId, month, year);
        const currency = await getUserCurrency(userId);
        return rows.map((b) => {
          const limit = parseFloat(String(b.amount));
          return {
            currency, // budgets are set in the user's main currency
            category: b.category.name,
            limit,
            spent: b.spent,
            remaining: limit - b.spent,
            overBudget: b.spent > limit,
          };
        });
      },
    }),
  });
}
