import { describe, it, expect } from "vitest";
import { monthStartUTC, monthEndUTC } from "@/lib/dates";

describe("UTC month bounds", () => {
  it("starts at midnight UTC on the 1st, whatever the server timezone", () => {
    expect(monthStartUTC(2026, 10).toISOString()).toBe("2026-11-01T00:00:00.000Z");
  });

  it("ends one millisecond before the next month starts", () => {
    expect(monthEndUTC(2026, 9).toISOString()).toBe("2026-10-31T23:59:59.999Z");
    expect(monthEndUTC(2028, 1).toISOString()).toBe("2028-02-29T23:59:59.999Z"); // leap year
  });

  it("handles months that overflow the year", () => {
    expect(monthStartUTC(2026, -1).toISOString()).toBe("2025-12-01T00:00:00.000Z");
    expect(monthStartUTC(2026, 12).toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(monthEndUTC(2026, 11).toISOString()).toBe("2026-12-31T23:59:59.999Z");
  });

  it("keeps a transaction stored at 23:59:59 UTC on the last day inside that month", () => {
    const tx = new Date("2026-10-31T23:59:59Z").getTime();
    expect(tx >= monthStartUTC(2026, 9).getTime() && tx <= monthEndUTC(2026, 9).getTime()).toBe(true);
    expect(tx >= monthStartUTC(2026, 10).getTime()).toBe(false);
  });
});
