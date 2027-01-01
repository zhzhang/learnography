import { addDays } from "./day";

const ACTIVE_DAYS_PER_FREEZE = 5;
const MAX_FREEZES = 2;

export type StreakDayKind = "active" | "freeze";
/** A row of `streak_days`. `localDate` is a learning day, as YYYY-MM-DD. */
export type StreakDay = { localDate: string; kind: StreakDayKind };

export type Streak = {
  /** Active days in a row. A frozen day keeps the streak but does not add to it. */
  current: number;
  longest: number;
  /** Freezes that the learner holds now. */
  freezes: number;
  /** A session already counts for today. */
  doneToday: boolean;
  /** Every day that kept the streak, with the freezes that are not saved yet. */
  days: ReadonlyMap<string, StreakDayKind>;
};

/**
 * Replays the days in order. A missed day takes a freeze when the learner holds
 * one, and ends the streak otherwise. Today is never a missed day.
 *
 * Freezes are found here and not by a daily job, so the learner sees them at once
 * and a day without a visit needs no write. `daysToSave` stores them later.
 */
export function readStreak(saved: StreakDay[], today: string): Streak {
  const kinds = new Map(saved.map(({ localDate, kind }) => [localDate, kind]));
  const dates = [...kinds.keys()].sort();
  const days = new Map<string, StreakDayKind>();
  let current = 0;
  let longest = 0;
  let freezes = 0;
  let activeDays = 0;

  const first = dates[0];
  const last = dates[dates.length - 1];
  const yesterday = addDays(today, -1);
  // After a move to the west, the last active day can be later than today.
  const end = last > yesterday ? last : yesterday;
  for (let day = first; day && day <= end; day = addDays(day, 1)) {
    const kind = kinds.get(day) ?? (freezes > 0 ? "freeze" : null);
    if (kind === null) {
      current = 0;
      continue;
    }
    days.set(day, kind);
    if (kind === "freeze") {
      freezes = Math.max(0, freezes - 1);
      continue;
    }
    current += 1;
    longest = Math.max(longest, current);
    activeDays += 1;
    if (activeDays % ACTIVE_DAYS_PER_FREEZE === 0) {
      freezes = Math.min(MAX_FREEZES, freezes + 1);
    }
  }
  return { current, longest, freezes, doneToday: isDone(saved, today), days };
}

/**
 * A later day also counts as today. The learner flew west, and the same hours
 * must not count twice.
 */
const isDone = (saved: StreakDay[], today: string) =>
  saved.some(({ localDate }) => localDate >= today);

/**
 * The rows that a completed session adds: the freezes that were used since the
 * last active day, then today. Empty when today already counts.
 */
export function daysToSave(saved: StreakDay[], today: string): StreakDay[] {
  if (isDone(saved, today)) {
    return [];
  }
  const known = new Set(saved.map(({ localDate }) => localDate));
  const used = [...readStreak(saved, today).days]
    .filter(([localDate]) => !known.has(localDate))
    .map(([localDate, kind]) => ({ localDate, kind }));
  return [...used, { localDate: today, kind: "active" }];
}

/** What an active day did to the freezes, for the session-complete screen. */
export function freezeNews(
  saved: StreakDay[],
  day: string,
): { used: number; earned: boolean } {
  const before = saved.filter(({ localDate }) => localDate < day);
  const { days, freezes } = readStreak(before, day);
  let used = 0;
  while (days.get(addDays(day, -1 - used)) === "freeze") {
    used += 1;
  }
  const after = readStreak(
    [...before, { localDate: day, kind: "active" }],
    day,
  );
  return { used, earned: after.freezes > freezes };
}

export type WeekDay = {
  localDate: string;
  kind: StreakDayKind | null;
  isToday: boolean;
};

export type StreakView = Omit<Streak, "days"> & {
  /** The last seven learning days, oldest first. */
  week: WeekDay[];
};

/** The streak as the screens show it. */
export function viewStreak(saved: StreakDay[], today: string): StreakView {
  const { days, ...streak } = readStreak(saved, today);
  return {
    ...streak,
    week: Array.from({ length: 7 }, (_, i) => {
      const localDate = addDays(today, i - 6);
      return {
        localDate,
        kind: days.get(localDate) ?? null,
        isToday: localDate === today,
      };
    }),
  };
}
