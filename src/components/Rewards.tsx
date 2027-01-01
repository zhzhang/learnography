import { StreakPanel } from "@/components/StreakPanel";
import type { XpReason } from "@/domain/xp";
import type { SessionSummary } from "@/server/session-summary";

const LABELS: Record<XpReason, [one: string, many: string]> = {
  lesson_completed: ["Lesson completed", "Lessons completed"],
  correct_answer: ["Correct answer", "Correct answers"],
  serious_attempt: ["Serious try", "Serious tries"],
  detour_completed: ["Side quest completed", "Side quests completed"],
};

/** What a completed session earned, and what it did for the streak. */
export function Rewards({
  summary: { xp, xpTotal, streak, freezes },
}: {
  summary: SessionSummary;
}) {
  const earned = xp.reduce((sum, { amount }) => sum + amount, 0);
  return (
    <div className="flex w-full flex-col gap-5">
      {xp.length > 0 ? (
        <dl className="flex flex-col gap-1.5 text-sm">
          {xp.map(({ reason, count, amount }) => (
            <div key={reason} className="flex justify-between gap-4">
              <dt>
                {LABELS[reason][count === 1 ? 0 : 1]}
                {count > 1 ? ` × ${count}` : ""}
              </dt>
              <dd className="tabular-nums">+{amount} XP</dd>
            </div>
          ))}
          <div className="flex justify-between gap-4 border-t border-current/20 pt-1.5 font-semibold">
            <dt>Total</dt>
            <dd className="tabular-nums">+{earned} XP</dd>
          </div>
        </dl>
      ) : null}
      <StreakPanel streak={streak} xp={xpTotal} />
      {freezes.used > 0 ? (
        <p className="text-sm">
          {freezes.used === 1
            ? "A freeze covered the day you missed."
            : `${freezes.used} freezes covered the days you missed.`}
        </p>
      ) : null}
      {freezes.earned ? (
        <p className="text-sm">
          You earned a streak freeze today. It covers a missed day by itself.
        </p>
      ) : null}
    </div>
  );
}
