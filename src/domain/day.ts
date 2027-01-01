const DAY_ENDS_AT_HOUR = 3;

/** The learning day as YYYY-MM-DD. It ends at 3 a.m. in the learner's timezone. */
export function learningDay(now: Date, timezone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, Number(value)]),
  );
  // Date arithmetic in UTC, where every day has 24 hours.
  const day = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  if (parts.hour < DAY_ENDS_AT_HOUR) {
    day.setUTCDate(day.getUTCDate() - 1);
  }
  return day.toISOString().slice(0, 10);
}
