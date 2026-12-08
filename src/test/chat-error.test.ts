import { describe, it, expect } from "vitest";
import { friendlyChatError, ASSISTANT_UNAVAILABLE, ASSISTANT_OFF } from "@/lib/chat-error";

describe("friendlyChatError", () => {
  it("hides provider errors, however they arrive", () => {
    for (const raw of [
      "invalid x-api-key",
      '{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}',
      '{"error":"Chat request failed"}',
      "Failed to fetch",
      "",
      undefined,
    ]) {
      expect(friendlyChatError(raw), String(raw)).toBe(ASSISTANT_UNAVAILABLE);
    }
  });

  it("never repeats the raw text", () => {
    expect(friendlyChatError("invalid x-api-key sk-ant-secret")).not.toContain("sk-ant");
  });

  it("explains a rate limit and an expired session", () => {
    expect(friendlyChatError('{"error":"Too many requests. Please try again later."}')).toContain("too quickly");
    expect(friendlyChatError('{"error":"You have asked the assistant 5 questions in the last 24 hours, the most allowed. Please try again later."}')).toContain("last 24 hours");
    expect(friendlyChatError('{"error":"Unauthorized"}')).toContain("sign in again");
  });

  it("keeps the message the route sends for provider failures", () => {
    expect(friendlyChatError(ASSISTANT_UNAVAILABLE)).toBe(ASSISTANT_UNAVAILABLE);
  });

  it("says so plainly when the assistant is turned off", () => {
    expect(friendlyChatError(JSON.stringify({ error: ASSISTANT_OFF }))).toBe(ASSISTANT_OFF);
  });
});
