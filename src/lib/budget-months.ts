export interface Period {
  month: number; // 1-12
  year: number;
}

/** The calendar month before `period` (January rolls back to December of the previous year). */
export function previousPeriod({ month, year }: Period): Period {
  return month === 1 ? { month: 12, year: year - 1 } : { month: month - 1, year };
}
