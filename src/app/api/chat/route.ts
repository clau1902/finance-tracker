import { NextRequest } from "next/server";
import { streamText, stepCountIs, convertToModelMessages, UIMessage } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { requireAuth, applyRateLimit, validateOrigin } from "@/lib/api";
import { CHAT_SYSTEM_PROMPT } from "@/lib/chat-prompt";
import { chatTools } from "@/lib/chat-tools";
import { ASSISTANT_UNAVAILABLE, ASSISTANT_OFF } from "@/lib/chat-error";
import { hasAiConsent, isAiConfigured } from "@/lib/ai-consent";
import { safeError } from "@/lib/safe-error";
import { recordAiUsage } from "@/lib/ai-usage";
import { cachedSystem, withCacheBreakpoint } from "@/lib/chat-cache";

const MODEL = "claude-sonnet-4-6";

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
  const started = Date.now();

  try {
  const modelMessages = await convertToModelMessages(messages);

  const result = streamText({
    model: anthropic(MODEL),
    system: cachedSystem(CHAT_SYSTEM_PROMPT(now)),
    messages: modelMessages,
    prepareStep: ({ messages: stepMessages }) => ({ messages: withCacheBreakpoint(stepMessages) }),
    stopWhen: stepCountIs(5),
    tools: chatTools(userId!, now),
    // Sizes and counts only, to measure what a question costs. Nothing the user typed or was shown.
    onFinish: ({ steps, totalUsage }) =>
      recordAiUsage({
        userId: userId!,
        model: MODEL,
        messageCount: messages.length,
        steps: steps.length,
        inputTokens: totalUsage.inputTokens,
        outputTokens: totalUsage.outputTokens,
        cacheReadTokens: totalUsage.inputTokenDetails?.cacheReadTokens,
        cacheWriteTokens: totalUsage.inputTokenDetails?.cacheWriteTokens,
        toolNames: steps.flatMap((s) => s.toolCalls.map((c) => c.toolName)),
        durationMs: Date.now() - started,
      }),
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
