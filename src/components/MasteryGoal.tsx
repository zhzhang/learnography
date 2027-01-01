import { MUTED } from "@/components/ui";
import { PASS_SCORE } from "@/domain/grading";
import { EXERCISES_FOR_MASTERY, type Mastery } from "@/domain/mastery";

const percent = (share: number) => `${Math.floor(share * 100 + 1e-6)}%`;

/** What is left until the concept is mastered. */
export function MasteryGoal({ mastery }: { mastery: Mastery }) {
  const { lessonsDone, lessonsPlanned, exercises, average, mastered } = mastery;
  if (mastered) {
    return (
      <p className="text-sm font-medium text-emerald-800 dark:text-emerald-300">
        You have mastered this concept. It comes back in short reviews.
      </p>
    );
  }
  return (
    <p className={MUTED}>
      <span className="font-medium">To master it:</span>{" "}
      {lessonsPlanned > 0
        ? `${lessonsDone} of ${lessonsPlanned} ${lessonsPlanned === 1 ? "lesson" : "lessons"} done`
        : "finish its lessons"}
      {", and "}
      {average === null
        ? `an average of ${percent(PASS_SCORE)} on ${EXERCISES_FOR_MASTERY} exercises`
        : exercises < EXERCISES_FOR_MASTERY
          ? `${exercises} of ${EXERCISES_FOR_MASTERY} exercises done, with an average of ${percent(average)} (goal: ${percent(PASS_SCORE)})`
          : `an average of ${percent(average)} on the last ${EXERCISES_FOR_MASTERY} exercises (goal: ${percent(PASS_SCORE)})`}
      . Practice exercises count.
    </p>
  );
}
