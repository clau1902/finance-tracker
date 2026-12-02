/**
 * Prints what the AI assistant has cost lately. Run: npm run ai:usage [days]
 * Reads sizes and counts only (see ai-usage.ts); there is no question text to show.
 */
import { gte } from "drizzle-orm";
import { db } from "./db";
import { aiUsage } from "./schema";
import { safeError } from "./safe-error";
import { summarizeUsage, PRICES_PER_MILLION, RETENTION_DAYS } from "./ai-usage";

async function main() {
  const days = Math.min(RETENTION_DAYS, Math.max(1, Number(process.argv[2]) || 30));
  const rows = await db.select().from(aiUsage).where(gte(aiUsage.createdAt, new Date(Date.now() - days * 86_400_000)));
  const s = summarizeUsage(rows);
  const usd = (n: number | null, digits = 4) => (n === null ? "unknown (model has no listed price)" : `$${n.toFixed(digits)}`);

  console.log(`AI assistant, last ${days} days`);
  if (s.questions === 0) {
    console.log("No questions recorded.");
    return;
  }
  console.log(`  questions: ${s.questions} from ${s.users} user(s); model(s): ${s.models.join(", ")}`);
  console.log(`  estimated total: ${usd(s.totalCost, 2)}`);
  console.log(
    `  per question, average: ${usd(s.perQuestion.cost)}  (${s.perQuestion.inputTokens} tokens in, ${s.perQuestion.outputTokens} out, ${s.perQuestion.steps} steps, ${s.perQuestion.seconds}s)`
  );
  console.log(
    `  per question, typical vs worst: ${usd(s.typicalVsWorst.medianCost)} vs ${usd(s.typicalVsWorst.worstCost)}  (${s.typicalVsWorst.medianInputTokens} vs ${s.typicalVsWorst.worstInputTokens} tokens in)`
  );
  console.log(`  input served from cache: ${Math.round(s.cachedShare * 100)}%`);
  console.log(`  lookups used: ${s.mostUsedLookups.map((l) => `${l.name} x${l.uses}`).join(", ") || "none"}`);
  console.log("  heaviest questions:");
  for (const h of s.heaviest) {
    console.log(`    ${h.inputTokens} in / ${h.outputTokens} out, ${h.steps} steps, ${h.messages} messages, ${usd(h.cost)}  [${h.tools || "no lookups"}]`);
  }
  console.log(
    `\nDollar figures use list prices written in src/lib/ai-usage.ts (${Object.keys(PRICES_PER_MILLION).join(", ")}). Check Anthropic's pricing page.`
  );
}

main()
  .catch((err) => {
    console.error("Could not read usage:", safeError(err));
    process.exitCode = 1;
  })
  .finally(() => process.exit());
