import { describe, it, expect } from "vitest";
import { parseId, parseOptionalId, parsePagination, escapeLike } from "@/lib/params";

describe("parseId", () => {
  it("accepts positive integers", () => {
    expect(parseId("1")).toBe(1);
    expect(parseId("12345")).toBe(12345);
  });

  it.each(["12abc", "-1", "0", "1.5", "", " 1", "1e3", "NaN", "99999999999999999999"])(
    "rejects %j",
    (value) => expect(parseId(value)).toBeNull()
  );

  it("rejects null/undefined", () => {
    expect(parseId(null)).toBeNull();
    expect(parseId(undefined)).toBeNull();
  });
});

describe("parseOptionalId", () => {
  it("returns undefined when absent or empty", () => {
    expect(parseOptionalId(null)).toBeUndefined();
    expect(parseOptionalId("")).toBeUndefined();
  });
  it("returns the id when valid and null when malformed", () => {
    expect(parseOptionalId("7")).toBe(7);
    expect(parseOptionalId("abc")).toBeNull();
  });
});

describe("parsePagination", () => {
  const q = (s: string) => new URLSearchParams(s);

  it("uses defaults", () => {
    expect(parsePagination(q(""))).toEqual({ limit: 50, offset: 0 });
  });
  it("reads valid values", () => {
    expect(parsePagination(q("limit=10&offset=20"))).toEqual({ limit: 10, offset: 20 });
    expect(parsePagination(q("limit=200"))).toEqual({ limit: 200, offset: 0 });
  });
  it.each(["limit=abc", "limit=0", "limit=-5", "limit=201", "limit=1.5", "offset=-1", "offset=x"])(
    "rejects %s",
    (s) => expect(parsePagination(q(s))).toBeNull()
  );
});

describe("escapeLike", () => {
  it("escapes wildcards and the escape character", () => {
    expect(escapeLike("100%")).toBe("100\\%");
    expect(escapeLike("a_b")).toBe("a\\_b");
    expect(escapeLike("back\\slash")).toBe("back\\\\slash");
  });
  it("leaves ordinary text alone", () => {
    expect(escapeLike("coffee shop")).toBe("coffee shop");
  });
});
