/**
 * Which recurring payments are expected between two days, for the AI assistant.
 * These are predictions from past transactions (see recurring.ts). Pure.
 */
import { convertToBase } from "@/lib/fx";
import { isoDay, upcomingDates, type RecurringPayment } from "@/lib/recurring";
import { conversionNotes } from "@/lib/spending-analysis";

const round2 = (n: number) => Math.round(n * 100) / 100;

export function listUpcoming(
  recurring: RecurringPayment[],
  from: Date,
  to: Date,
  main: string,
  rates: Record<string, number>
) {
  const converted = new Set<string>();
  const unconverted = new Set<string>();

  const expected = recurring
    .flatMap((p) => upcomingDates(p, from, to).map((date) => ({ p, date })))
    .sort((a, b) => a.date.localeCompare(b.date));

  const side = (type: "expense" | "income") => {
    let total = 0;
    const items = expected
      .filter((e) => e.p.type === type)
      .map(({ p, date }) => {
        const value = convertToBase(p.amount, p.currency, main, rates);
        if (value === null) unconverted.add(p.currency);
        else {
          total += value;
          if (p.currency !== main) converted.add(p.currency);
        }
        return {
          name: p.name,
          date,
          amount: p.amount,
          currency: p.currency,
          amountVaries: p.amountVaries,
          category: p.categoryName,
          frequency: p.frequency,
        };
      });
    return { items, total: round2(total) };
  };

  const bills = side("expense");
  const income = side("income");
  const today = isoDay(from);

  return {
    currency: main,
    from: today,
    to: isoDay(to),
    bills: bills.items,
    billsTotal: bills.total,
    expectedIncome: income.items,
    expectedIncomeTotal: income.total,
    /** Due before today but no matching transaction yet: paid under another name, delayed or cancelled. */
    notSeenYet: recurring
      .filter((p) => p.nextDate < today)
      .map((p) => ({ name: p.name, type: p.type, expectedDate: p.nextDate, amount: p.amount, currency: p.currency })),
    notes: [
      "These are predictions from repeating past transactions. Yearly and quarterly payments, new ones and one-off bills are not included.",
      ...conversionNotes(main, [...converted], [...unconverted]),
    ],
  };
}
