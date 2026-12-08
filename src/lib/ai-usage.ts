/**
 * Measuring what the AI assistant costs. One row per answered question holds
 * sizes and counts only: never the question, the answer or any of the user's
 * figures. Rows are deleted after RETENTION_DAYS.
 */
import { and, count, eq, gte, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { aiUsage } from "@/lib/schema";
import { safeError } from "@/lib/safe-error";

export const RETENTION_DAYS = 90;

export interface UsageInput {
  userId: number;
  model: string;
  messageCount: number;
  steps: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  toolNames: string[];
  durationMs: number;
}

/** Stores one question's size. Never throws: measuring must not break an answer. */
export async function recordAiUsage(u: UsageInput, reservationId: number): Promise<void> {
  try {
    await db.update(aiUsage).set({
      userId: u.userId,
      model: u.model,
      messageCount: u.messageCount,
      steps: u.steps,
      inputTokens: u.inputTokens ?? 0,
      outputTokens: u.outputTokens ?? 0,
      cacheReadTokens: u.cacheReadTokens ?? 0,
      cacheWriteTokens: u.cacheWriteTokens ?? 0,
      tools: [...new Set(u.toolNames)].join(","),
      durationMs: Math.max(0, Math.round(u.durationMs)),
    }).where(and(eq(aiUsage.id, reservationId), eq(aiUsage.userId, u.userId)));
  } catch (err) {
    console.error("[ai-usage] Could not record usage:", safeError(err));
  }
}

/** Reserve a rolling quota slot before contacting the provider. */
export async function reserveQuestion(userId: number, since: Date, limit: number, model: string, messageCount: number) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(71024, ${userId}::int)`);
    const [row] = await tx.select({ n: count() }).from(aiUsage)
      .where(and(eq(aiUsage.userId, userId), gte(aiUsage.createdAt, since)));
    if (row.n >= limit) return null;
    const [slot] = await tx.insert(aiUsage).values({
      userId, model, messageCount, steps: 0, inputTokens: 0, outputTokens: 0, durationMs: 0,
    }).returning({ id: aiUsage.id });
    return slot.id;
  }, { isolationLevel: "read committed" });
}

/** Deletes usage rows older than the retention period. */
export async function purgeOldAiUsage(now: Date = new Date()): Promise<void> {
  await db.delete(aiUsage).where(lt(aiUsage.createdAt, new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000)));
}

/**
 * List prices in US dollars per million tokens, as published when this was
 * written. Prices change: check Anthropic's pricing page before relying on the
 * dollar figures. A model that is not listed gets token counts only.
 */
export const PRICES_PER_MILLION: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};
/** Writing to the cache costs this many times the normal input price (5-minute cache). */
const CACHE_WRITE_FACTOR = 1.25;

export interface UsageRow {
  userId: number;
  model: string;
  messageCount: number;
  steps: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  tools: string;
  durationMs: number;
}

/** Estimated cost of one question in dollars, or null for a model without a listed price. */
export function estimateCost(r: UsageRow): number | null {
  const p = PRICES_PER_MILLION[r.model];
  if (!p) return null;
  const plainInput = Math.max(0, r.inputTokens - r.cacheReadTokens - r.cacheWriteTokens);
  return (
    (plainInput * p.input + r.cacheReadTokens * p.cacheRead + r.cacheWriteTokens * p.input * CACHE_WRITE_FACTOR + r.outputTokens * p.output) /
    1_000_000
  );
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const round = (n: number, digits = 4) => Math.round(n * 10 ** digits) / 10 ** digits;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

/** Totals, averages and the heaviest questions, for the owner to read. */
export function summarizeUsage(rows: UsageRow[]) {
  const questions = rows.length;
  const costs = rows.map(estimateCost);
  const priced = costs.every((c) => c !== null);
  const totalCost = priced ? sum(costs as number[]) : null;
  const inputTokens = sum(rows.map((r) => r.inputTokens));
  const cacheRead = sum(rows.map((r) => r.cacheReadTokens));

  const toolCounts = new Map<string, number>();
  for (const r of rows) for (const t of r.tools.split(",").filter(Boolean)) toolCounts.set(t, (toolCounts.get(t) ?? 0) + 1);

  const sortedCosts = priced ? (costs as number[]).slice().sort((a, b) => a - b) : [];
  const sortedInput = rows.map((r) => r.inputTokens).sort((a, b) => a - b);

  return {
    questions,
    users: new Set(rows.map((r) => r.userId)).size,
    models: [...new Set(rows.map((r) => r.model))],
    perQuestion: {
      inputTokens: questions ? Math.round(inputTokens / questions) : 0,
      outputTokens: questions ? Math.round(sum(rows.map((r) => r.outputTokens)) / questions) : 0,
      steps: questions ? round(sum(rows.map((r) => r.steps)) / questions, 2) : 0,
      seconds: questions ? round(sum(rows.map((r) => r.durationMs)) / questions / 1000, 1) : 0,
      cost: totalCost !== null && questions ? round(totalCost / questions) : null,
    },
    typicalVsWorst: {
      medianInputTokens: percentile(sortedInput, 0.5),
      worstInputTokens: sortedInput[sortedInput.length - 1] ?? 0,
      medianCost: priced && questions ? round(percentile(sortedCosts, 0.5)) : null,
      worstCost: priced && questions ? round(sortedCosts[sortedCosts.length - 1]) : null,
    },
    totalCost: totalCost !== null ? round(totalCost, 2) : null,
    /** Share of input tokens that were served from the cache (cheap). */
    cachedShare: inputTokens > 0 ? round(cacheRead / inputTokens, 2) : 0,
    mostUsedLookups: [...toolCounts].sort((a, b) => b[1] - a[1]).map(([name, uses]) => ({ name, uses })),
    heaviest: rows
      .map((r, i) => ({ inputTokens: r.inputTokens, outputTokens: r.outputTokens, steps: r.steps, messages: r.messageCount, tools: r.tools, cost: costs[i] === null ? null : round(costs[i] as number) }))
      .sort((a, b) => b.inputTokens - a.inputTokens)
      .slice(0, 5),
  };
}
