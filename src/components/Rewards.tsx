import { StreakPanel } from "@/components/StreakPanel";
import type { SessionSummary } from "@/server/session-summary";

/** What a completed session did for the streak. */
export function Rewards({
  summary: { streak, freezes },
}: {
  summary: SessionSummary;
}) {
  return (
    <div className="flex w-full flex-col gap-5">
      <StreakPanel streak={streak} />
      {freezes.used > 0 ? (
        <p className="text-sm">
          {freezes.used === 1
            ? "A freeze covered the day you missed."
            : `${freezes.used} freezes covered the days you missed.`}
        </p>
      ) : null}
      {freezes.earned ? (
        <p className="text-sm">
          You earned a streak freeze. It covers a missed day by itself.
        </p>
      ) : null}
    </div>
  );
}
