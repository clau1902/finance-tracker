import { describe, it, expect } from "vitest";
import { balanceEffect } from "@/lib/balance";
import { parseDate, parseRangeEnd } from "@/lib/dates";

describe("balanceEffect", () => {
  it("adds income and subtracts expenses", () => {
    expect(balanceEffect("income", 100)).toBe(100);
    expect(balanceEffect("expense", 100)).toBe(-100);
  });

  it("does not move the balance for transfers", () => {
    expect(balanceEffect("transfer", 100)).toBe(0);
  });

  it("accepts numeric strings (numeric columns come back as strings)", () => {
    expect(balanceEffect("expense", "12.50")).toBe(-12.5);
    expect(balanceEffect("income", "12.50")).toBe(12.5);
  });
});

describe("parseDate", () => {
  it("returns a Date for valid input", () => {
    expect(parseDate("2026-03-01")?.toISOString()).toBe("2026-03-01T00:00:00.000Z");
  });

  it("returns null for invalid input", () => {
    expect(parseDate("not-a-date")).toBeNull();
    expect(parseDate("")).toBeNull();
  });
});

describe("parseRangeEnd", () => {
  it("treats a date-only value as the end of that day", () => {
    expect(parseRangeEnd("2026-03-31")?.toISOString()).toBe("2026-03-31T23:59:59.999Z");
  });

  it("includes a transaction made late on the last day of the range", () => {
    const end = parseRangeEnd("2026-03-31")!;
    expect(new Date("2026-03-31T18:30:00Z") <= end).toBe(true);
    expect(new Date("2026-04-01T00:00:00Z") <= end).toBe(false);
  });

  it("keeps an explicit time as given", () => {
    expect(parseRangeEnd("2026-03-31T10:00:00Z")?.toISOString()).toBe("2026-03-31T10:00:00.000Z");
  });

  it("returns null for invalid input", () => {
    expect(parseRangeEnd("nope")).toBeNull();
  });
});
