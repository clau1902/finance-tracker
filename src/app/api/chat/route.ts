import { NextRequest } from "next/server";
import { streamText, tool, stepCountIs, convertToModelMessages, UIMessage } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { z } from "zod";
import { db } from "@/lib/db";
import { transactions, accounts } from "@/lib/schema";
import { eq, and, gte, lte, sum, desc, ilike } from "drizzle-orm";
import { hiddenAccountSecrets } from "@/lib/account-columns";
import { requireAuth, applyRateLimit, validateOrigin } from "@/lib/api";
import { escapeLike } from "@/lib/params";
import { getBudgetsWithSpent } from "@/lib/budget-spend";
import { getUserCurrency } from "@/lib/user-currency";
import { getSpendingInsights } from "@/lib/spending-insights-data";
import { CHAT_SYSTEM_PROMPT } from "@/lib/chat-prompt";
import { ASSISTANT_UNAVAILABLE, ASSISTANT_OFF } from "@/lib/chat-error";
import { hasAiConsent, isAiConfigured } from "@/lib/ai-consent";
import { parseDate, parseRangeEnd, monthStartUTC, monthEndUTC } from "@/lib/dates";
import { safeError } from "@/lib/safe-error";

export const maxDuration = 30;

const MAX_MESSAGES = 50;

export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`chat:${userId}`, 20);
  if (rl) return rl;

  let messages: UIMessage[];
  try {
    const body = await req.json();
    if (!Array.isArray(body?.messages) || body.messages.length === 0 || body.messages.length > MAX_MESSAGES) {
      return Response.json(
        { error: `messages must be a non-empty array of at most ${MAX_MESSAGES}` },
        { status: 400 }
      );
    }
    messages = body.messages;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // The assistant only exists where an AI key is set up, and it sends the user's questions and
  // related figures to an outside service, so it only runs for people who agreed to that.
  // (Both are checked after the input is validated.)
  if (!isAiConfigured()) {
    return Response.json({ error: ASSISTANT_UNAVAILABLE }, { status: 503 });
  }
  if (!(await hasAiConsent(userId!))) {
    return Response.json({ error: ASSISTANT_OFF }, { status: 403 });
  }

  const now = new Date();

  try {
  const modelMessages = await convertToModelMessages(messages);

  const result = streamText({
    model: anthropic("claude-sonnet-4-6"),
    system: CHAT_SYSTEM_PROMPT(now),
    messages: modelMessages,
    stopWhen: stepCountIs(5),
    tools: {
      getSpendingInsights: tool({
        description:
          "Figures for suggesting where the user could spend less: average monthly spending per category over the last full months, whether each category is rising or falling, this month so far and where it is heading, recurring expenses (each with its category), categories over budget, and unfinished savings goals with how much per month they need. Everything is in the user's main currency. Use it for any question about cutting costs, saving more or reaching a goal.",
        inputSchema: z.object({}),
        execute: async () => getSpendingInsights(userId!, now),
      }),

      getAccounts: tool({
        description: "Get all the user's accounts with current balances and currencies",
        inputSchema: z.object({}),
        execute: async () => {
          const rows = await db
            .select()
            .from(accounts)
            .where(eq(accounts.userId, userId!));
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
          "Get transactions filtered by type, date range, or search term",
        inputSchema: z.object({
          limit: z
            .number()
            .min(1)
            .max(50)
            .default(20)
            .describe("Number of transactions to return"),
          type: z
            .enum(["income", "expense", "all"])
            .default("all")
            .describe("Filter by type"),
          search: z
            .string()
            .optional()
            .describe("Search text in transaction description"),
          fromDate: z
            .string()
            .optional()
            .describe("Start date, ISO format e.g. 2026-03-01"),
          toDate: z
            .string()
            .optional()
            .describe("End date, ISO format e.g. 2026-03-31"),
        }),
        execute: async ({ limit, type, search, fromDate, toDate }) => {
          const conditions = [eq(transactions.userId, userId!)];
          if (type !== "all") conditions.push(eq(transactions.type, type));
          if (fromDate) {
            const from = parseDate(fromDate);
            if (!from) return { error: `Invalid fromDate: ${fromDate}` };
            conditions.push(gte(transactions.date, from));
          }
          if (toDate) {
            // A date-only toDate includes that whole day.
            const to = parseRangeEnd(toDate);
            if (!to) return { error: `Invalid toDate: ${toDate}` };
            conditions.push(lte(transactions.date, to));
          }
          if (search)
            conditions.push(ilike(transactions.description, `%${escapeLike(search)}%`));

          const rows = await db.query.transactions.findMany({
            where: and(...conditions),
            with: { category: true, account: { columns: hiddenAccountSecrets } },
            orderBy: [desc(transactions.date)],
            limit,
          });

          return rows.map((t) => ({
            description: t.description,
            amount: parseFloat(String(t.amount)),
            type: t.type,
            date: new Date(t.date).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
            }),
            category: t.category?.name ?? "Uncategorized",
            account: t.account?.name,
            currency: (t.account as { currency?: string })?.currency ?? "USD",
          }));
        },
      }),

      getSpendingSummary: tool({
        description: "Get total income and expenses for a specific month",
        inputSchema: z.object({
          month: z.number().min(1).max(12).describe("Month number 1–12"),
          year: z.number().describe("Year, e.g. 2026"),
        }),
        execute: async ({ month, year }) => {
          const start = monthStartUTC(year, month - 1);
          const end = monthEndUTC(year, month - 1);

          const incomeRows = await db
            .select({ currency: accounts.currency, total: sum(transactions.amount) })
            .from(transactions)
            .innerJoin(accounts, eq(transactions.accountId, accounts.id))
            .where(
              and(
                eq(transactions.userId, userId!),
                eq(transactions.type, "income"),
                gte(transactions.date, start),
                lte(transactions.date, end)
              )
            )
            .groupBy(accounts.currency);

          const expenseRows = await db
            .select({ currency: accounts.currency, total: sum(transactions.amount) })
            .from(transactions)
            .innerJoin(accounts, eq(transactions.accountId, accounts.id))
            .where(
              and(
                eq(transactions.userId, userId!),
                eq(transactions.type, "expense"),
                gte(transactions.date, start),
                lte(transactions.date, end)
              )
            )
            .groupBy(accounts.currency);

          const income: Record<string, number> = {};
          for (const r of incomeRows)
            income[r.currency] = parseFloat(String(r.total || 0));

          const expenses: Record<string, number> = {};
          for (const r of expenseRows)
            expenses[r.currency] = parseFloat(String(r.total || 0));

          return { month, year, income, expenses };
        },
      }),

      getBudgetStatus: tool({
        description:
          "Get the user's budgets and how much has been spent against each",
        inputSchema: z.object({
          month: z.number().min(1).max(12).describe("Month number 1–12"),
          year: z.number().describe("Year, e.g. 2026"),
        }),
        execute: async ({ month, year }) => {
          const rows = await getBudgetsWithSpent(userId!, month, year);
          const currency = await getUserCurrency(userId!);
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
        description: "Get expense spending broken down by category for a date range",
        inputSchema: z.object({
          fromDate: z.string().describe("Start date ISO format e.g. 2026-03-01"),
          toDate: z.string().describe("End date ISO format e.g. 2026-03-31"),
        }),
        execute: async ({ fromDate, toDate }) => {
          const from = parseDate(fromDate);
          const to = parseRangeEnd(toDate);
          if (!from || !to) return { error: "Invalid fromDate or toDate" };

          const rows = await db.query.transactions.findMany({
            where: and(
              eq(transactions.userId, userId!),
              eq(transactions.type, "expense"),
              gte(transactions.date, from),
              lte(transactions.date, to)
            ),
            with: { category: true, account: { columns: hiddenAccountSecrets } },
          });

          const catMap: Record<
            string,
            { total: number; count: number; currency: string }
          > = {};
          for (const t of rows) {
            const name = t.category?.name ?? "Uncategorized";
            const currency =
              (t.account as { currency?: string })?.currency ?? "USD";
            if (!catMap[name]) catMap[name] = { total: 0, count: 0, currency };
            catMap[name].total += parseFloat(String(t.amount));
            catMap[name].count++;
          }

          return Object.entries(catMap)
            .map(([category, { total, count, currency }]) => ({
              category,
              total,
              count,
              currency,
            }))
            .sort((a, b) => b.total - a.total);
        },
      }),
    },
  });

  return result.toUIMessageStreamResponse({
    // Errors from the AI provider (bad key, outage, quota) go to the log, not to the user.
    onError: (err) => {
      console.error("[chat] Provider error:", safeError(err));
      return ASSISTANT_UNAVAILABLE;
    },
  });
  } catch (err) {
    console.error("[chat] Error:", safeError(err));
    return new Response(JSON.stringify({ error: "Chat request failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
