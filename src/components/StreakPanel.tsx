import { MUTED } from "@/components/ui";
import type { StreakView, WeekDay } from "@/domain/streak";

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

function encourage({ current, longest, doneToday }: StreakView): string {
  if (doneToday) {
    return "Today counts.";
  }
  if (current > 0) {
    return "One session today keeps it going.";
  }
  return longest > 0
    ? `One session starts a new streak. Your best is ${plural(longest, "day")}.`
    : "Your first session starts a streak.";
}

export function StreakPanel({ streak, xp }: { streak: StreakView; xp: number }) {
  return (
    <section
      aria-label="Streak"
      className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4"
    >
      <div>
        <p className="text-lg font-semibold">
          {plural(streak.current, "day")} in a row
        </p>
        <p className={MUTED}>{encourage(streak)}</p>
      </div>
      <Week days={streak.week} />
      <p className={MUTED}>
        {plural(streak.freezes, "freeze")} · {xp} XP
      </p>
    </section>
  );
}

const DAY_STYLES = {
  active: "border-emerald-500 bg-emerald-500 text-white",
  freeze:
    "border-sky-400 bg-sky-100 text-sky-900 dark:border-sky-600 dark:bg-sky-950 dark:text-sky-200",
  none: "border-zinc-300 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400",
};

function Week({ days }: { days: WeekDay[] }) {
  const format = (localDate: string, weekday: "narrow" | "long") =>
    new Intl.DateTimeFormat("en-US", { weekday, timeZone: "UTC" }).format(
      new Date(localDate),
    );
  return (
    <ol aria-label="The last seven days" className="flex gap-1.5">
      {days.map(({ localDate, kind, isToday }) => {
        const state =
          kind === "active"
            ? "session done"
            : kind === "freeze"
              ? "covered by a freeze"
              : isToday
                ? "no session yet"
                : "no session";
        const label = `${isToday ? "Today" : format(localDate, "long")}: ${state}`;
        return (
          <li
            key={localDate}
            title={label}
            className={`flex size-7 items-center justify-center rounded-full border text-xs font-medium ${DAY_STYLES[kind ?? "none"]} ${isToday ? "outline-2 outline-offset-2 outline-foreground" : ""}`}
          >
            <span className="sr-only">{label}</span>
            <span aria-hidden>{format(localDate, "narrow")}</span>
          </li>
        );
      })}
    </ol>
  );
}
