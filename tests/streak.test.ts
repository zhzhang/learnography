import { describe, expect, test } from "bun:test";
import { addDays, learningDay } from "@/domain/day";
import {
  daysToSave,
  freezeNews,
  readStreak,
  type StreakDay,
  viewStreak,
} from "@/domain/streak";

const LA = "America/Los_Angeles";
const START = "2026-03-01";

/** One letter per day from START: `a` active, `f` a saved freeze, `.` no row. */
const saved = (pattern: string): StreakDay[] =>
  [...pattern].flatMap((letter, i) =>
    letter === "."
      ? []
      : [
          {
            localDate: addDays(START, i),
            kind: letter === "a" ? ("active" as const) : ("freeze" as const),
          },
        ],
  );
/** The streak on the day after the pattern. */
const read = (pattern: string) =>
  readStreak(saved(pattern), addDays(START, pattern.length));
/** Completes one session on every `a` and saves what the app would save. */
function live(pattern: string): StreakDay[] {
  const rows: StreakDay[] = [];
  [...pattern].forEach((letter, i) => {
    if (letter === "a") {
      rows.push(...daysToSave(rows, addDays(START, i)));
    }
  });
  return rows;
}

describe("the learning day", () => {
  test("ends at 3 a.m. and not before", () => {
    expect(learningDay(new Date("2027-01-15T10:59:59.999Z"), LA)).toBe(
      "2027-01-14",
    );
    expect(learningDay(new Date("2027-01-15T11:00:00Z"), LA)).toBe("2027-01-15");
  });

  test("crosses a month, a year and a leap day", () => {
    expect(learningDay(new Date("2027-01-01T09:00:00Z"), LA)).toBe("2026-12-31");
    expect(learningDay(new Date("2028-03-01T09:00:00Z"), LA)).toBe("2028-02-29");
  });

  test("the clock goes forward: 1:59 is followed by 3:00, which starts the day", () => {
    expect(learningDay(new Date("2027-03-14T09:59:59Z"), LA)).toBe("2027-03-13");
    expect(learningDay(new Date("2027-03-14T10:00:00Z"), LA)).toBe("2027-03-14");
  });

  test("the clock goes back: the second 1:30 still belongs to the day before", () => {
    for (const time of ["08:30", "09:30", "10:59"]) {
      expect(learningDay(new Date(`2027-11-07T${time}:00Z`), LA)).toBe(
        "2027-11-06",
      );
    }
    expect(learningDay(new Date("2027-11-07T11:00:00Z"), LA)).toBe("2027-11-07");
  });

  test("the streak goes on through both clock changes", () => {
    for (const noon of ["2027-03-12T20:00:00Z", "2027-11-05T19:00:00Z"]) {
      const times = Array.from(
        { length: 5 },
        (_, i) => new Date(Date.parse(noon) + i * 24 * 3600 * 1000),
      );
      const rows: StreakDay[] = [];
      for (const time of times) {
        rows.push(...daysToSave(rows, learningDay(time, LA)));
      }
      expect(rows.map(({ kind }) => kind)).toEqual(Array(5).fill("active"));
      expect(readStreak(rows, learningDay(times[4], LA)).current).toBe(5);
    }
  });
});

describe("the streak", () => {
  test("is empty without a session", () => {
    expect(readStreak([], START)).toMatchObject({
      current: 0,
      longest: 0,
      freezes: 0,
      doneToday: false,
    });
  });

  test("today is not missed until it is over", () => {
    expect(read("aa")).toMatchObject({ current: 2, doneToday: false });
    expect(readStreak(saved("aa"), addDays(START, 1))).toMatchObject({
      current: 2,
      doneToday: true,
    });
  });

  test("breaks after a missed day without a freeze, and keeps the best", () => {
    expect(read("aaa.")).toMatchObject({ current: 0, longest: 3 });
    expect(read("aaa.a")).toMatchObject({ current: 1, longest: 3 });
  });

  test("the order of the rows does not matter", () => {
    const rows = saved("aaaaaaf");
    const today = addDays(START, 7);
    expect(readStreak(rows.toReversed(), today)).toEqual(readStreak(rows, today));
  });
});

describe("freezes", () => {
  test("every fifth active day earns one", () => {
    expect(read("aaaa").freezes).toBe(0);
    expect(read("aaaaa").freezes).toBe(1);
    expect(read("aaaaaaaaa").freezes).toBe(1);
    expect(read("aaaaaaaaaa").freezes).toBe(2);
  });

  test("active days count toward one across a broken streak", () => {
    expect(read("aaa..aa").freezes).toBe(1);
  });

  test("the learner holds at most two", () => {
    expect(read("a".repeat(15)).freezes).toBe(2);
    // Two are used, so the next five days earn one again.
    expect(read(`${"a".repeat(15)}..aaaaa`).freezes).toBe(1);
  });

  test("one applies by itself to a missed day, which does not add to the count", () => {
    const streak = read("aaaaa.");
    expect(streak).toMatchObject({ current: 5, freezes: 0 });
    expect(streak.days.get(addDays(START, 5))).toBe("freeze");
    expect(read("aaaaa.a").current).toBe(6);
  });

  test("two cover two days, and a third missed day breaks the streak", () => {
    const ten = "a".repeat(10);
    expect(read(`${ten}..`)).toMatchObject({ current: 10, freezes: 0 });
    expect(read(`${ten}...`)).toMatchObject({ current: 0, longest: 10 });
  });

  test("a freeze earned today does not cover yesterday", () => {
    expect(read("aaaa.a")).toMatchObject({ current: 1, freezes: 1 });
  });

  test("a completed session saves the used freezes and today", () => {
    expect(daysToSave(saved("aaaaa"), addDays(START, 6))).toEqual([
      { localDate: addDays(START, 5), kind: "freeze" },
      { localDate: addDays(START, 6), kind: "active" },
    ]);
  });

  test("saved rows give the same streak as rows that are not saved yet", () => {
    for (const pattern of [
      "aaaaa.a",
      "aaaaa.a.a",
      `${"a".repeat(12)}..aaa.aaaa...a`,
      "aaa..aaaaaa.a",
    ]) {
      const today = addDays(START, pattern.length);
      expect(readStreak(live(pattern), today)).toEqual(
        readStreak(saved(pattern), today),
      );
    }
  });

  test("the session-complete screen names used and earned freezes", () => {
    const day = (i: number) => addDays(START, i);
    expect(freezeNews(live("aaaaa"), day(4))).toEqual({ used: 0, earned: true });
    expect(freezeNews(live("aaaaa.a"), day(6))).toEqual({
      used: 1,
      earned: false,
    });
    // It describes its own day, also when the learner opens it later.
    expect(freezeNews(live("aaaaa.aaa"), day(4))).toEqual({
      used: 0,
      earned: true,
    });
    // At the cap, nothing is earned.
    expect(freezeNews(live("a".repeat(15)), day(14)).earned).toBe(false);
  });
});

describe("a day counts once", () => {
  test("a second session on the same day saves nothing", () => {
    expect(daysToSave(saved("aaa"), addDays(START, 2))).toEqual([]);
  });

  test("moving west does not count the same hours twice", () => {
    const now = new Date("2027-01-15T03:30:00Z");
    const tokyo = learningDay(now, "Asia/Tokyo");
    const la = learningDay(now, LA);
    expect([tokyo, la]).toEqual(["2027-01-15", "2027-01-14"]);
    const rows: StreakDay[] = [
      { localDate: "2027-01-14", kind: "active" },
      { localDate: tokyo, kind: "active" },
    ];
    expect(daysToSave(rows, la)).toEqual([]);
    expect(readStreak(rows, la)).toMatchObject({ current: 2, doneToday: true });
    // A day later in the west is the day that already counts.
    expect(daysToSave(rows, "2027-01-15")).toEqual([]);
    expect(daysToSave(rows, "2027-01-16")).toHaveLength(1);
  });

  test("moving west from a day without an earlier row still counts today", () => {
    const rows: StreakDay[] = [{ localDate: "2027-01-15", kind: "active" }];
    expect(readStreak(rows, "2027-01-14")).toMatchObject({
      current: 1,
      doneToday: true,
    });
  });

  test("moving east keeps the streak, because the days are still in a row", () => {
    const now = new Date("2027-01-15T20:00:00Z");
    const rows: StreakDay[] = [
      { localDate: learningDay(now, LA), kind: "active" },
    ];
    const later = new Date("2027-01-16T01:00:00Z");
    const tokyo = learningDay(later, "Asia/Tokyo");
    expect(tokyo).toBe("2027-01-16");
    rows.push(...daysToSave(rows, tokyo));
    expect(readStreak(rows, tokyo).current).toBe(2);
  });
});

test("the last week ends today and shows freezes that are not saved yet", () => {
  const { week } = viewStreak(saved("aaaaa."), addDays(START, 6));
  expect(week).toHaveLength(7);
  expect(week.map(({ kind }) => kind)).toEqual([
    ...Array(5).fill("active"),
    "freeze",
    null,
  ]);
  expect(week.map(({ isToday }) => isToday).lastIndexOf(true)).toBe(6);
  expect(week.filter(({ isToday }) => isToday)).toHaveLength(1);
});
