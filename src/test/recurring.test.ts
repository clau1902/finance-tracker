import { describe, it, expect } from "vitest";
import { detectRecurring, displayName, monthlyAmount, upcomingDates, type RecurringInput } from "@/lib/recurring";

let nextId = 1;
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const tx = (description: string, amount: number, date: string, over: Partial<RecurringInput> = {}): RecurringInput => ({
  id: nextId++,
  description,
  amount,
  type: "expense",
  date: d(date),
  categoryId: 5,
  categoryName: "Subscriptions",
  currency: "EUR",
  ...over,
});
const NOW = d("2026-11-23");

describe("detectRecurring", () => {
  it("finds a monthly subscription", () => {
    const [p] = detectRecurring(
      [tx("NETFLIX.COM 4412", 12.99, "2026-08-05"), tx("NETFLIX.COM 7731", 12.99, "2026-09-05"), tx("NETFLIX.COM 1190", 12.99, "2026-10-05"), tx("NETFLIX.COM 2208", 12.99, "2026-11-05")],
      NOW
    );
    expect(p).toMatchObject({ name: "NETFLIX.COM", frequency: "monthly", amount: 12.99, amountVaries: false, occurrences: 4, lastDate: "2026-11-05", nextDate: "2026-12-05", status: "on-track", type: "expense" });
  });

  it("needs at least three occurrences", () => {
    expect(detectRecurring([tx("Netflix", 12.99, "2026-09-05"), tx("Netflix", 12.99, "2026-10-05")], NOW)).toEqual([]);
  });

  it("finds salary as recurring income", () => {
    const [p] = detectRecurring(
      [tx("Nomina ACME SL", 2400, "2026-09-01", { type: "income" }), tx("Nomina ACME SL", 2400, "2026-10-01", { type: "income" }), tx("Nomina ACME SL", 2400, "2026-11-02", { type: "income" })],
      NOW
    );
    expect(p).toMatchObject({ type: "income", frequency: "monthly", amount: 2400, nextDate: "2026-12-02" });
  });

  it("tolerates a few days of drift (weekends) in the rhythm", () => {
    const r = detectRecurring([tx("Alquiler piso", 900, "2026-08-01"), tx("Alquiler piso", 900, "2026-09-03"), tx("Alquiler piso", 900, "2026-10-01"), tx("Alquiler piso", 900, "2026-11-02")], NOW);
    expect(r).toHaveLength(1);
  });

  it("does not flag a shop visited at irregular intervals with varying amounts", () => {
    const r = detectRecurring(
      [tx("Mercadona Centro", 43.2, "2026-10-02"), tx("Mercadona Centro", 12.1, "2026-10-04"), tx("Mercadona Centro", 77.8, "2026-10-11"), tx("Mercadona Centro", 25.5, "2026-10-19"), tx("Mercadona Centro", 61, "2026-11-01")],
      NOW
    );
    expect(r).toEqual([]);
  });

  it("does not flag a daily coffee", () => {
    const rows = Array.from({ length: 10 }, (_, i) => tx("Cafeteria Sol", 1.5, `2026-11-${String(10 + i).padStart(2, "0")}`));
    expect(detectRecurring(rows, NOW)).toEqual([]);
  });

  it("finds weekly and biweekly rhythms", () => {
    const weekly = ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16"].map((x) => tx("Gimnasio Fit", 10, x));
    const biweekly = ["2026-10-09", "2026-10-23", "2026-11-06", "2026-11-20"].map((x) => tx("Limpieza Ana", 40, x));
    const byName = Object.fromEntries(detectRecurring([...weekly, ...biweekly], NOW).map((p) => [p.name, p]));
    expect(byName["Gimnasio Fit"]).toMatchObject({ frequency: "weekly", nextDate: "2026-11-23" });
    expect(byName["Limpieza Ana"]).toMatchObject({ frequency: "biweekly", nextDate: "2026-12-04" });
  });

  it("flags a bill whose amount varies when the rhythm is perfect", () => {
    const [p] = detectRecurring(
      [tx("Iberdrola Clientes", 48, "2026-08-10"), tx("Iberdrola Clientes", 71, "2026-09-10"), tx("Iberdrola Clientes", 55, "2026-10-10"), tx("Iberdrola Clientes", 66, "2026-11-10")],
      NOW
    );
    expect(p).toMatchObject({ amountVaries: true, frequency: "monthly" });
    expect(p.amount).toBe(66); // median of the last three: 71, 55, 66
  });

  it("does not treat varying amounts as recurring with only three occurrences", () => {
    expect(detectRecurring([tx("Iberdrola", 48, "2026-09-10"), tx("Iberdrola", 71, "2026-10-10"), tx("Iberdrola", 90, "2026-11-10")], NOW)).toEqual([]);
  });

  it("uses the latest price after a price rise", () => {
    const [p] = detectRecurring([tx("Spotify", 9.99, "2026-08-14"), tx("Spotify", 9.99, "2026-09-14"), tx("Spotify", 10.99, "2026-10-14"), tx("Spotify", 10.99, "2026-11-14")], NOW);
    expect(p.amount).toBe(10.99);
  });

  it("drops a subscription that stopped long ago", () => {
    expect(detectRecurring([tx("Old Gym", 30, "2026-02-01"), tx("Old Gym", 30, "2026-03-01"), tx("Old Gym", 30, "2026-04-01")], NOW)).toEqual([]);
  });

  it("marks a payment as late when it is overdue but the series is recent", () => {
    const [p] = detectRecurring([tx("Seguro Coche", 60, "2026-08-05"), tx("Seguro Coche", 60, "2026-09-05"), tx("Seguro Coche", 60, "2026-10-05")], NOW);
    expect(p).toMatchObject({ status: "late", nextDate: "2026-11-05" });
  });

  it("keeps different currencies, types and merchants apart", () => {
    const rows = [
      ...["2026-09-05", "2026-10-05", "2026-11-05"].map((x) => tx("Cloud Host", 10, x, { currency: "USD" })),
      ...["2026-09-05", "2026-10-05", "2026-11-05"].map((x) => tx("Cloud Host", 10, x, { currency: "EUR" })),
    ];
    expect(detectRecurring(rows, NOW)).toHaveLength(2);
    // Two payments in each currency are not enough, even though four exist overall.
    const split = [tx("Host", 10, "2026-09-05", { currency: "USD" }), tx("Host", 10, "2026-10-05", { currency: "USD" }), tx("Host", 10, "2026-09-05", { currency: "EUR" }), tx("Host", 10, "2026-10-05", { currency: "EUR" })];
    expect(detectRecurring(split, NOW)).toEqual([]);
  });

  it("ignores transfers and a double-posted charge", () => {
    expect(detectRecurring(["2026-09-05", "2026-10-05", "2026-11-05"].map((x) => tx("Ahorro mensual", 100, x, { type: "transfer" })), NOW)).toEqual([]);
    const doubled = [tx("Netflix", 12.99, "2026-10-05"), tx("Netflix", 12.99, "2026-10-05"), tx("Netflix", 12.99, "2026-11-05")];
    expect(detectRecurring(doubled, NOW)).toEqual([]); // really only two payments
  });

  it("clamps month-end dates: 31 Jan -> 28 Feb", () => {
    const [p] = detectRecurring([tx("Hipoteca", 700, "2026-11-30"), tx("Hipoteca", 700, "2026-10-31"), tx("Hipoteca", 700, "2026-09-30")], d("2026-12-05"));
    expect(p.nextDate).toBe("2026-12-30");
    const [q] = detectRecurring([tx("Cuota", 20, "2027-01-31"), tx("Cuota", 20, "2026-12-31"), tx("Cuota", 20, "2026-11-30")], d("2027-02-01"));
    expect(q.nextDate).toBe("2027-02-28");
  });

  it("sorts by next payment date", () => {
    const rows = [
      ...["2026-08-20", "2026-09-20", "2026-10-20"].map((x) => tx("Zeta Seguro", 30, x)),
      ...["2026-09-08", "2026-10-08", "2026-11-08"].map((x) => tx("Alfa Cuota", 20, x)),
    ];
    expect(detectRecurring(rows, NOW).map((p) => p.name)).toEqual(["Zeta Seguro", "Alfa Cuota"]);
  });
});

describe("displayName", () => {
  it("removes reference numbers but keeps the merchant", () => {
    expect(displayName("NETFLIX.COM 2208")).toBe("NETFLIX.COM");
    expect(displayName("COMPRA TARJ 4512 Spotify AB")).toBe("COMPRA TARJ Spotify AB");
    expect(displayName("Alquiler piso")).toBe("Alquiler piso");
    expect(displayName("Gym 24")).toBe("Gym 24"); // short numbers are part of the name
  });

  it("falls back to the original when nothing is left", () => {
    expect(displayName("123456")).toBe("123456");
  });
});

describe("monthlyAmount", () => {
  it("normalises every frequency to a monthly cost", () => {
    expect(monthlyAmount({ amount: 12, frequency: "monthly" })).toBe(12);
    expect(monthlyAmount({ amount: 10, frequency: "weekly" })).toBe(43.33);
    expect(monthlyAmount({ amount: 40, frequency: "biweekly" })).toBe(86.67);
  });
});

describe("upcomingDates", () => {
  const base = { key: "k", name: "x", type: "expense" as const, currency: "EUR", amount: 1, amountVaries: false, categoryId: 1, categoryName: null, occurrences: 4, lastDate: "2026-11-01" };

  it("lists the expected dates inside the window, today included", () => {
    const monthly = { ...base, frequency: "monthly" as const, nextDate: "2026-11-23", status: "on-track" as const };
    expect(upcomingDates(monthly, d("2026-11-23"), d("2026-11-30"))).toEqual(["2026-11-23"]);
    expect(upcomingDates(monthly, d("2026-11-24"), d("2026-11-30"))).toEqual([]);
  });

  it("repeats weekly payments within the window", () => {
    const weekly = { ...base, frequency: "weekly" as const, nextDate: "2026-11-24", status: "on-track" as const };
    expect(upcomingDates(weekly, d("2026-11-23"), d("2026-12-15"))).toEqual(["2026-11-24", "2026-12-01", "2026-12-08", "2026-12-15"]);
  });

  it("does not predict a late payment", () => {
    expect(upcomingDates({ ...base, frequency: "monthly", nextDate: "2026-11-05", status: "late" }, d("2026-11-23"), d("2026-11-30"))).toEqual([]);
  });
});
