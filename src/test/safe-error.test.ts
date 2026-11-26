// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { APICallError } from "ai";
import { safeError, scrubMessage } from "@/lib/safe-error";

describe("safeError", () => {
  it("keeps a failed database query readable but drops the values it ran with", () => {
    const pg = Object.assign(new Error('duplicate key value violates unique constraint "users_email_lower_idx"'), {
      code: "23505",
      constraint: "users_email_lower_idx",
      table: "users",
      detail: "Key (lower(email))=(ana@example.com) already exists.",
    });
    const err = new DrizzleQueryError(
      'insert into "transactions" ("description", "amount") values ($1, $2)',
      ["Private Clinic Madrid", "1234.56"],
      pg
    );
    const out = safeError(err);
    for (const secret of ["Private Clinic", "1234.56", "ana@example.com"]) expect(out, secret).not.toContain(secret);
    expect(out).toContain('insert into "transactions"');
    expect(out).toContain("code=23505");
    expect(out).toContain("users_email_lower_idx");
    expect(out).toContain("Database query failed");
  });

  it("reports a failed AI request without the conversation or the figures sent with it", () => {
    const err = new APICallError({
      message: "invalid x-api-key",
      url: "https://api.anthropic.com/v1/messages",
      requestBodyValues: { messages: [{ content: "Why did I pay Private Clinic 1234.56?" }] },
      statusCode: 401,
      responseBody: '{"echo":"Private Clinic"}',
    });
    const out = safeError(err);
    expect(out).not.toContain("Private Clinic");
    expect(out).not.toContain("1234.56");
    expect(out).toContain("invalid x-api-key");
    expect(out).toContain("statusCode=401");
    expect(out).toContain("https://api.anthropic.com/v1/messages");
  });

  it("cleans the cause as well", () => {
    const cause = new Error('invalid input syntax for type integer: "my secret note"');
    const out = safeError(new Error("save failed", { cause }));
    expect(out).toContain("cause:");
    expect(out).not.toContain("my secret note");
  });

  it("keeps where it happened", () => {
    const out = safeError(new Error("boom"));
    expect(out).toContain("Error: boom");
    expect(out).toMatch(/\n\s+at /);
  });

  it("does not repeat the message through the stack", () => {
    const out = safeError(new Error("mail to ana@example.com refused"));
    expect(out).not.toContain("ana@example.com");
  });

  it("never prints a thrown object", () => {
    expect(safeError({ description: "Private Clinic" })).toBe("non-error value thrown (object)");
    expect(safeError("could not reach ana@example.com")).toBe("could not reach [email]");
    expect(safeError(undefined)).toContain("undefined");
  });
});

describe("scrubMessage", () => {
  it("removes addresses, keys, labelled values and quoted input", () => {
    expect(scrubMessage("rejected <ana.b+x@mail.example.co.uk>")).toBe("rejected <[email]>");
    expect(scrubMessage("bad token sk-ant-api03-abcdefghij1234567890XYZ")).toBe("bad token [token]");
    expect(scrubMessage("Failed query\nparams: 12,secret")).toBe("Failed query\nparams: [removed]");
    expect(scrubMessage('Type validation failed: Value: {"a":"secret"}')).toBe("Type validation failed: Value: [removed]");
    expect(scrubMessage('Unexpected token \'s\', "secret text" is not valid JSON')).not.toContain("secret text");
  });

  it("leaves ordinary messages and constraint names alone", () => {
    for (const m of [
      "connect ECONNREFUSED 127.0.0.1:1025",
      'violates unique constraint "email_verification_tokens_token_hash_unique"',
      "TrueLayer credential deletion failed: 401",
    ]) {
      expect(scrubMessage(m)).toBe(m);
    }
  });

  it("cuts very long messages", () => {
    expect(scrubMessage("word ".repeat(500)).length).toBeLessThanOrEqual(303);
  });
});

describe("server code never logs a raw error", () => {
  // One-off developer scripts that are run by hand, not part of the running app.
  const scripts = ["lib/seed.ts", "lib/fix-uncategorized.ts", "lib/update-category-colors.ts"];
  const root = join(process.cwd(), "src");

  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === "test" || name === "components" ? [] : files(path);
      return /\.tsx?$/.test(name) ? [path] : [];
    });

  it("passes every caught error through safeError", () => {
    const offenders = files(root)
      .filter((f) => !scripts.includes(relative(root, f)))
      .flatMap((f) =>
        readFileSync(f, "utf8")
          .split("\n")
          .map((line, i) => ({ line, where: `${relative(root, f)}:${i + 1}` }))
          .filter(({ line }) => /console\.\w+\(/.test(line))
          // Any mention of an error variable outside a safeError(...) call.
          .filter(({ line }) => /\b(err|error|e|cause)\b/.test(line.replace(/console\.\w+/g, "").replace(/safeError\([^()]*\)/g, "").replace(/(["'`])(?:(?!\1).)*\1/g, "")))
          .map(({ where }) => where)
      );
    expect(offenders).toEqual([]);
  });
});
