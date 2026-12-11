import { NextRequest } from "next/server";
import { streamText, wrapLanguageModel, stepCountIs, convertToModelMessages, type UIMessage, type LanguageModelUsage } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { requireAuth, applyRateLimit, validateOrigin } from "@/lib/api";
import { CHAT_SYSTEM_PROMPT } from "@/lib/chat-prompt";
import { chatTools } from "@/lib/chat-tools";
import { ASSISTANT_UNAVAILABLE, ASSISTANT_OFF } from "@/lib/chat-error";
import { hasAiConsent, isAiConfigured } from "@/lib/ai-consent";
import { safeError } from "@/lib/safe-error";
import { reserveQuestion, recordAiUsage } from "@/lib/ai-usage";
import { cleanConversation, dailyQuestionLimit } from "@/lib/chat-guard";
import { cachedSystem, withCacheBreakpoint } from "@/lib/chat-cache";

const MODEL = "claude-sonnet-4-6";

export const maxDuration = 30;

/** Room for a short answer after a few lookups; stops a runaway reply from costing more. */
const MAX_OUTPUT_TOKENS = 1_500;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const { userId, error } = await requireAuth();
  if (error) return error;

  const rl = applyRateLimit(`chat:${userId}`, 20);
  if (rl) return rl;

  const now = new Date();
  const tools = chatTools(userId!, now);

  // The conversation comes from the browser: rebuild it from what the chat really uses (see chat-guard.ts).
  let messages: UIMessage[];
  try {
    const body = await req.json();
    const cleaned = cleanConversation(body?.messages, Object.keys(tools));
    if ("error" in cleaned) return Response.json({ error: cleaned.error }, { status: 400 });
    messages = cleaned.messages;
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

  // A daily allowance per user, so one account cannot run up the AI bill.
  const limit = dailyQuestionLimit();
  const reservationId = await reserveQuestion(userId!, new Date(now.getTime() - DAY_MS), limit, MODEL, messages.length);
  if (reservationId === null) {
    return Response.json(
      { error: `You have asked the assistant ${limit} questions in the last 24 hours, the most allowed. Please try again later.` },
      { status: 429 }
    );
  }

  const started = Date.now();
  let recorded = false;
  const record = (steps: { toolCalls: { toolName: string }[]; usage: LanguageModelUsage }[], usage?: LanguageModelUsage) => {
    // The SDK can emit both abort and finish for the same stream.
    if (recorded) return;
    recorded = true;
    const total = usage ?? {
      inputTokens: steps.reduce((s, x) => s + (x.usage.inputTokens ?? 0), 0),
      outputTokens: steps.reduce((s, x) => s + (x.usage.outputTokens ?? 0), 0),
      inputTokenDetails: {
        cacheReadTokens: steps.reduce((s, x) => s + (x.usage.inputTokenDetails?.cacheReadTokens ?? 0), 0),
        cacheWriteTokens: steps.reduce((s, x) => s + (x.usage.inputTokenDetails?.cacheWriteTokens ?? 0), 0),
      },
    };
    return recordAiUsage({
      userId: userId!,
      model: MODEL,
      messageCount: messages.length,
      steps: steps.length,
      inputTokens: total.inputTokens,
      outputTokens: total.outputTokens,
      cacheReadTokens: total.inputTokenDetails?.cacheReadTokens,
      cacheWriteTokens: total.inputTokenDetails?.cacheWriteTokens,
      toolNames: steps.flatMap((s) => s.toolCalls.map((c) => c.toolName)),
      durationMs: Date.now() - started,
    }, reservationId);
  };

  try {
  // With the tools, earlier lookups sent back by the browser are cleaned the same way as new ones.
  const modelMessages = await convertToModelMessages(messages, { tools });

  const model = anthropic(MODEL);
  const remaining = (steps: { usage: LanguageModelUsage }[]) => steps.reduce((left, step) => left - (step.usage.outputTokens ?? MAX_OUTPUT_TOKENS), MAX_OUTPUT_TOKENS);
  const result = streamText({
    // The SDK default logs the entire provider error, including the request body.
    // The response handler below logs the failure once.
    onError: () => {},
    abortSignal: req.signal,
    model,
    system: cachedSystem(CHAT_SYSTEM_PROMPT(now)),
    messages: modelMessages,
    prepareStep: ({ messages: stepMessages, steps }) => ({
      messages: withCacheBreakpoint(stepMessages),
      model: wrapLanguageModel({ model, middleware: {
        specificationVersion: "v3",
        transformParams: async ({ params }) => ({ ...params, maxOutputTokens: remaining(steps) }),
      } }),
    }),
    stopWhen: [stepCountIs(5), ({ steps }) => remaining(steps) <= 0],
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    tools,
    // Sizes and counts only, to measure what a question costs. Nothing the user typed or was shown.
    // A question stopped part-way is recorded too, so it counts towards the daily allowance.
    onFinish: ({ steps, totalUsage }) => record(steps, totalUsage),
    onAbort: ({ steps }) => record(steps),
  });

  return result.toUIMessageStreamResponse({
    // Errors from the AI provider (bad key, outage, quota) go to the log, not to the user.
    onError: () => {
      console.error("[chat] Provider stream failed");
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
