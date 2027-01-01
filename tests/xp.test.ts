import { expect, test } from "bun:test";
import { rewardFor, XP } from "@/domain/xp";

const wrong = (answer: string) => ({ answer, passed: false, blank: false });
const right = (answer: string) => ({ answer, passed: true, blank: false });

test("the amounts follow the plan", () => {
  expect(XP).toEqual({
    lesson_completed: 10,
    correct_answer: 5,
    serious_attempt: 2,
    detour_completed: 15,
  });
});

test("an exercise pays for its first pass only", () => {
  expect(rewardFor([], right("2"))).toBe("correct_answer");
  expect(rewardFor([wrong("1")], right("2"))).toBe("correct_answer");
  expect(rewardFor([right("2")], right("2"))).toBeNull();
  expect(rewardFor([right("2")], wrong("3"))).toBeNull();
});

test("a wrong answer pays when it is new and not blank", () => {
  expect(rewardFor([], wrong("1"))).toBe("serious_attempt");
  expect(rewardFor([wrong("1")], wrong("3"))).toBe("serious_attempt");
  expect(rewardFor([wrong("1")], wrong(" 1\n"))).toBeNull();
  expect(
    rewardFor([], { answer: "$ $", passed: false, blank: true }),
  ).toBeNull();
});
