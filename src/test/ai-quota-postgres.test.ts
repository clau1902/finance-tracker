// @vitest-environment node
import { expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users, aiUsage } from "@/lib/schema";
import { reserveQuestion, recordAiUsage } from "@/lib/ai-usage";

it.skipIf(process.env.TEST_AI_QUOTA_POSTGRES !== "1")("reserves the final slot once across concurrent requests", async () => {
  const [user] = await db.insert(users).values({
    name: "Quota test", email: `${crypto.randomUUID()}@example.test`, password: "unused",
  }).returning({ id: users.id });
  try {
    const since = new Date(Date.now() - 86400000);
    const reserve = () => reserveQuestion(user.id, since, 1, "test-model", 1);
    const slots = (await Promise.all([reserve(), reserve(), reserve()])).filter(id => id !== null);
    expect(slots).toHaveLength(1);
    await recordAiUsage({ userId: user.id, model: "test-model", messageCount: 1, steps: 1, outputTokens: 7, toolNames: [], durationMs: 1 }, slots[0]);
    const rows = await db.select().from(aiUsage).where(eq(aiUsage.userId, user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].outputTokens).toBe(7);
  } finally {
    await db.delete(users).where(eq(users.id, user.id));
  }
});
