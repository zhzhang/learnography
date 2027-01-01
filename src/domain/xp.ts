export const XP = {
  lesson_completed: 10,
  correct_answer: 5,
  serious_attempt: 2,
  detour_completed: 15,
} as const;

export type XpReason = keyof typeof XP;
export const XP_REASONS = Object.keys(XP) as XpReason[];

type GradedAnswer = { answer: string; passed: boolean; blank: boolean };

/**
 * What an answer earns. An exercise pays for its first pass only. A wrong answer
 * is serious when it says something that the learner has not tried yet.
 */
export function rewardFor(
  earlier: GradedAnswer[],
  { answer, passed, blank }: GradedAnswer,
): "correct_answer" | "serious_attempt" | null {
  if (earlier.some((other) => other.passed)) {
    return null;
  }
  if (passed) {
    return "correct_answer";
  }
  const repeated = earlier.some(
    (other) => other.answer.trim() === answer.trim(),
  );
  return blank || repeated ? null : "serious_attempt";
}
