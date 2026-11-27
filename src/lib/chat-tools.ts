/**
 * What the AI assistant can look up. All tools only read, and each is bound to
 * the signed-in user: the model cannot ask for anyone else's data.
 */
import { tool } from "ai";
import { z } from "zod";
import { and, eq, gte, lte, sum } from "drizzle-orm";
import { db } from "@/lib/db";
import { transactions, accounts } from "@/lib/schema";
import { monthStartUTC, monthEndUTC } from "@/lib/dates";
import { getBudgetsWithSpent } from "@/lib/budget-spend";
import { getUserCurrency } from "@/lib/user-currency";
import { getSpendingInsights } from "@/lib/spending-insights-data";
import { getSafeToSpend } from "@/lib/safe-to-spend-data";
import {
  findTransactions,
  getCategoryBreakdown,
  getMonthComparison,
  getSpendingTotal,
  getUpcomingBills,
} from "@/lib/chat-queries";

const month = z.number().int().min(1).max(12).describe("Month number 1–12");
const year = z.number().int().min(2000).max(2100).describe("Year, e.g. 2026");
const search = z.string().max(100).optional().describe("Text to find in the transaction description, e.g. a shop name");
const category = z.string().max(100).optional().describe('Category name, e.g. "Groceries" or "Uncategorized"');
const fromDate = z.string().optional().describe("Start date, ISO format e.g. 2026-03-01");
const toDate = z.string().optional().describe("End date (included), ISO format e.g. 2026-03-31");

export function chatTools(userId: number, now: Date) {
  return {
    getSpendingInsights: tool({
      description:
        "Figures for suggesting where the user could spend less: average monthly spending per category over the last full months, whether each category is rising or falling, this month so far and where it is heading, recurring expenses (each with its category), categories over budget, and unfinished savings goals with how much per month they need. Everything is in the user's main currency. Use it for any question about cutting costs, saving more or reaching a goal.",
      inputSchema: z.object({}),
      execute: async () => getSpendingInsights(userId, now),
    }),

    getSpendingTotal: tool({
      description:
        'Total, count, monthly breakdown and merchants for ALL transactions matching the filters, in the user\'s main currency. Use it for every "how much" or "how many times" question, e.g. spending at a shop, in a category or over a year. Leave the dates out to cover all history. Transfers between own accounts are not counted.',
      inputSchema: z.object({
        type: z.enum(["income", "expense"]).default("expense"),
        search,
        category,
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
        untilDate: z.string().optional().describe("Last day to include, ISO format e.g. 2026-03-31"),
      }),
      execute: async ({ untilDate }) => getUpcomingBills(userId, untilDate, now),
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
        fromDate,
        toDate,
      }),
      execute: async ({ limit, ...filters }) => findTransactions(userId, filters, limit),
    }),

    getSpendingSummary: tool({
      description: "Get total income and expenses for a specific month, listed per currency",
      inputSchema: z.object({ month, year }),
      execute: async ({ month, year }) => {
        const start = monthStartUTC(year, month - 1);
        const end = monthEndUTC(year, month - 1);

        const totals = async (type: "income" | "expense") => {
          const rows = await db
            .select({ currency: accounts.currency, total: sum(transactions.amount) })
            .from(transactions)
            .innerJoin(accounts, eq(transactions.accountId, accounts.id))
            .where(
              and(
                eq(transactions.userId, userId),
                eq(transactions.type, type),
                gte(transactions.date, start),
                lte(transactions.date, end)
              )
            )
            .groupBy(accounts.currency);
          return Object.fromEntries(rows.map((r) => [r.currency, parseFloat(String(r.total || 0))]));
        };

        return { month, year, income: await totals("income"), expenses: await totals("expense") };
      },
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

    getCategoryBreakdown: tool({
      description:
        "Expense spending broken down by category for a date range, in the user's main currency (other currencies converted)",
      inputSchema: z.object({
        fromDate: z.string().describe("Start date ISO format e.g. 2026-03-01"),
        toDate: z.string().describe("End date ISO format e.g. 2026-03-31"),
      }),
      execute: async ({ fromDate, toDate }) => getCategoryBreakdown(userId, fromDate, toDate),
    }),
  };
}
