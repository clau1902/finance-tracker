// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

const h = vi.hoisted(() => ({ inserted: [] as unknown[], deleted: [] as SQL[], failInsert: false }));
vi.mock("@/lib/db", () => ({
  db: {
    update: () => ({
      set: (v: unknown) => ({ where: async () => {
        if (h.failInsert) {
          // What a failed Drizzle query looks like: the values travel in `params`.
          throw Object.assign(new Error('Failed query: insert into "ai_usage" values ($1)\nparams: secret,tok-123'), {
            query: 'insert into "ai_usage" values ($1)',
            params: ["secret", "tok-123"],
          });
        }
        h.inserted.push(v);
      } }),
    }),
    delete: () => ({ where: async (w: SQL) => void h.deleted.push(w) }),
  },
}));

import { estimateCost, purgeOldAiUsage, recordAiUsage, summarizeUsage, RETENTION_DAYS, type UsageRow } from "@/lib/ai-usage";

const row = (over: Partial<UsageRow> = {}): UsageRow => ({
  userId: 1, model: "claude-sonnet-4-6", messageCount: 1, steps: 2, inputTokens: 10_000, outputTokens: 500,
  cacheReadTokens: 0, cacheWriteTokens: 0, tools: "getSpendingTotal", durationMs: 4000, ...over,
});

beforeEach(() => {
  h.inserted = [];
  h.deleted = [];
  h.failInsert = false;
});

describe("recordAiUsage", () => {
  it("stores sizes and counts, with each lookup named once", async () => {
    await recordAiUsage({
      userId: 7, model: "claude-sonnet-4-6", messageCount: 3, steps: 3, inputTokens: 9000, outputTokens: 400,
      toolNames: ["getSpendingTotal", "getSafeToSpend", "getSpendingTotal"], durationMs: 3210.6,
    }, 17);
    expect(h.inserted).toEqual([
      { userId: 7, model: "claude-sonnet-4-6", messageCount: 3, steps: 3, inputTokens: 9000, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 0, tools: "getSpendingTotal,getSafeToSpend", durationMs: 3211 },
    ]);
  });

  it("has no column that could hold what the user typed or was shown", async () => {
    await recordAiUsage({ userId: 7, model: "m", messageCount: 1, steps: 1, toolNames: [], durationMs: 1 }, 17);
    expect(Object.keys(h.inserted[0] as object).sort()).toEqual(
      ["cacheReadTokens", "cacheWriteTokens", "durationMs", "inputTokens", "messageCount", "model", "outputTokens", "steps", "tools", "userId"]
    );
  });

  it("never breaks an answer, and logs no values, when the database fails", async () => {
    h.failInsert = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(recordAiUsage({ userId: 7, model: "m", messageCount: 1, steps: 1, toolNames: [], durationMs: 1 }, 17)).resolves.toBeUndefined();
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("[ai-usage]");
    expect(logged).toContain("Database query failed");
    expect(logged).not.toMatch(/secret|tok-123/);
    log.mockRestore();
  });
});

describe("purgeOldAiUsage", () => {
  it("deletes rows older than the retention period", async () => {
    await purgeOldAiUsage(new Date("2026-12-01T00:00:00Z"));
    const { params } = new PgDialect().sqlToQuery(h.deleted[0]);
    expect(RETENTION_DAYS).toBe(90);
    expect(params).toEqual(["2026-09-02T00:00:00.000Z"]);
  });
});

describe("estimateCost", () => {
  it("prices input, output and cached input separately", () => {
    // 10,000 in at $3/M + 500 out at $15/M
    expect(estimateCost(row())).toBeCloseTo(0.03 + 0.0075, 6);
    // 8,000 of the input read from the cache at $0.30/M
    expect(estimateCost(row({ cacheReadTokens: 8000 }))).toBeCloseTo(2000 * 3e-6 + 8000 * 0.3e-6 + 0.0075, 6);
    // cache writes cost 1.25x the input price
    expect(estimateCost(row({ cacheWriteTokens: 4000 }))).toBeCloseTo(6000 * 3e-6 + 4000 * 3.75e-6 + 0.0075, 6);
  });

  it("does not guess a price for an unknown model", () => {
    expect(estimateCost(row({ model: "some-new-model" }))).toBeNull();
  });
});

describe("summarizeUsage", () => {
  it("averages, finds the typical and worst question, and counts lookups", () => {
    const s = summarizeUsage([
      row({ inputTokens: 6000, outputTokens: 200, steps: 2, tools: "getSpendingTotal" }),
      row({ inputTokens: 10_000, outputTokens: 400, steps: 2, tools: "getSpendingTotal,getSafeToSpend", userId: 2 }),
      row({ inputTokens: 44_000, outputTokens: 600, steps: 5, tools: "getTransactions", durationMs: 12_000, messageCount: 20 }),
    ]);
    expect(s).toMatchObject({ questions: 3, users: 2, models: ["claude-sonnet-4-6"] });
    expect(s.perQuestion).toMatchObject({ inputTokens: 20_000, outputTokens: 400, steps: 3, seconds: 6.7 });
    expect(s.typicalVsWorst).toMatchObject({ medianInputTokens: 10_000, worstInputTokens: 44_000 });
    expect(s.typicalVsWorst.worstCost).toBeGreaterThan(s.typicalVsWorst.medianCost!);
    expect(s.mostUsedLookups[0]).toEqual({ name: "getSpendingTotal", uses: 2 });
    expect(s.heaviest[0]).toMatchObject({ inputTokens: 44_000, messages: 20 });
    const expectedTotal = 6000 * 3e-6 + 200 * 15e-6 + (10_000 * 3e-6 + 400 * 15e-6) + (44_000 * 3e-6 + 600 * 15e-6);
    expect(s.totalCost).toBeCloseTo(expectedTotal, 2);
  });

  it("shows how much input came from the cache", () => {
    expect(summarizeUsage([row({ inputTokens: 10_000, cacheReadTokens: 7500 })]).cachedShare).toBe(0.75);
  });

  it("says the cost is unknown when any model has no listed price", () => {
    const s = summarizeUsage([row(), row({ model: "some-new-model" })]);
    expect(s.totalCost).toBeNull();
    expect(s.perQuestion.cost).toBeNull();
    expect(s.perQuestion.inputTokens).toBe(10_000);
  });

  it("copes with no questions", () => {
    expect(summarizeUsage([])).toMatchObject({ questions: 0, totalCost: 0, mostUsedLookups: [], heaviest: [] });
  });
});
