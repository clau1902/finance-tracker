// @vitest-environment node
import { describe, it, expect } from "vitest";
import { createAnthropic } from "@ai-sdk/anthropic";
import { streamText, tool, stepCountIs } from "ai";
import { z } from "zod";
import { cachedSystem, withCacheBreakpoint } from "@/lib/chat-cache";

type Body = { system?: { cache_control?: unknown }[]; messages: { role: string; content: { type: string; cache_control?: unknown }[] }[] };

/** Anthropic's streaming format, just enough for one text answer or one tool call. */
function sse(events: object[]): Response {
  const text = events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
  return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
}
const start = { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], usage: { input_tokens: 10, output_tokens: 1 } } };
const toolCall = () =>
  sse([
    start,
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "tu_1", name: "lookup", input: {} } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{}" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 5 } },
    { type: "message_stop" },
  ]);
const answer = () =>
  sse([
    start,
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Done." } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 3 } },
    { type: "message_stop" },
  ]);

describe("what is sent to Anthropic", () => {
  it("marks the instructions and the newest message on every round trip, and nothing else", async () => {
    const bodies: Body[] = [];
    const responses = [toolCall, answer];
    const provider = createAnthropic({
      apiKey: "test-key",
      fetch: (async (_url: unknown, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return responses[bodies.length - 1]();
      }) as typeof fetch,
    });

    const result = streamText({
      model: provider("claude-sonnet-4-6"),
      system: cachedSystem("You are an assistant."),
      messages: [{ role: "user", content: "How much did I spend?" }],
      stopWhen: stepCountIs(3),
      tools: { lookup: tool({ description: "Look something up", inputSchema: z.object({}), execute: async () => ({ total: 42 }) }) },
      prepareStep: ({ messages }) => ({ messages: withCacheBreakpoint(messages) }),
    });
    await result.text;

    expect(bodies).toHaveLength(2);
    const marked = (b: Body) => [
      ...(b.system ?? []).filter((s) => s.cache_control),
      ...b.messages.flatMap((m) => m.content.filter((c) => c.cache_control)),
    ];
    for (const body of bodies) {
      expect(body.system![0].cache_control).toEqual({ type: "ephemeral" });
      expect(marked(body)).toHaveLength(2); // well under the limit of four
    }
    // First round trip: the question carries the marker.
    const first = bodies[0].messages;
    expect(first[first.length - 1].content.at(-1)!.cache_control).toEqual({ type: "ephemeral" });
    // Second round trip: the lookup result is last and carries it; the question no longer does.
    const second = bodies[1].messages;
    expect(second[second.length - 1].content.at(-1)).toMatchObject({ type: "tool_result", cache_control: { type: "ephemeral" } });
    expect(second[0].content.some((c) => c.cache_control)).toBe(false);
  });
});

describe("withCacheBreakpoint", () => {
  it("copies instead of changing the messages it is given", () => {
    const original = [{ role: "user" as const, content: "hi" }];
    const marked = withCacheBreakpoint(original);
    expect(original[0]).not.toHaveProperty("providerOptions");
    expect(marked[0]).toHaveProperty("providerOptions.anthropic.cacheControl.type", "ephemeral");
  });
  it("copes with no messages", () => {
    expect(withCacheBreakpoint([])).toEqual([]);
  });
});
