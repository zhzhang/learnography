import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  applyFindings,
  countSectionWords,
  isRequired,
} from "@/domain/corrections";
import { type StoredCards, toSections } from "@/domain/lesson";
import { LlmOutputError } from "@/llm/run";
import type { TaskOutput } from "@/llm/tasks";
import type { Finding } from "@/llm/tasks/verify-cards";
import { correctCards, sectionLimit } from "@/server/corrected-cards";
import absoluteValue from "./recorded/absolute-value.json";
import hilbertSpace from "./recorded/hilbert-space.json";
import { script } from "./scripted-run";

const finding = (patch: Partial<Finding> = {}): Finding => ({
  card: 1,
  kind: "unlabelled",
  subject: "subject",
  impact: "",
  blocks: true,
  problem: "problem",
  edits: [],
  ...patch,
});
const edit = (find: string, replace: string) => [{ find, replace }];
const options = { prerequisites: [] as string[], maxWords: 100 };
const sections = [
  { title: "Intro", body: "one two three" },
  { title: "Card", body: "If $a > 0$, then\n$-a < 0$. It is *so*." },
];

describe("isRequired", () => {
  test.each([
    ["false", true, true],
    ["undefined", true, false],
    ["unlabelled", true, false],
    ["explained_later", false, false],
    ["no_failing_case", false, false],
  ] as const)("%s", (kind, blocking, notBlocking) => {
    expect(isRequired(finding({ kind, blocks: true }), [])).toBe(blocking);
    expect(isRequired(finding({ kind, blocks: false }), [])).toBe(notBlocking);
  });

  test("a prerequisite is never undefined, but its facts can lack a label", () => {
    const known = ["Cauchy Sequence"];
    const subject = "Cauchy sequences";
    expect(isRequired(finding({ kind: "undefined", subject }), known)).toBe(
      false,
    );
    expect(isRequired(finding({ kind: "unlabelled", subject }), known)).toBe(
      true,
    );
    expect(
      isRequired(finding({ kind: "undefined", subject: "complete" }), known),
    ).toBe(true);
  });
});

describe("applyFindings", () => {
  const apply = (findings: Finding[], maxWords: number | null = 100) =>
    applyFindings(sections, findings, { ...options, maxWords });

  test("changes only the passage, also when the line breaks differ", () => {
    const { sections: result, applied } = apply([
      finding({
        edits: edit("then $-a < 0$.", "then $-a < 0$ (`$&` and `$1`)."),
      }),
    ]);
    expect(result[0]).toBe(sections[0]);
    expect(result[1].body).toBe(
      "If $a > 0$, then $-a < 0$ (`$&` and `$1`). It is *so*.",
    );
    expect(applied).toHaveLength(1);
  });

  test.each([
    ["no edit", []],
    ["text that is not there", edit("missing", "x")],
    ["text that occurs twice", edit("$", "x")],
    ["nothing to find", edit(" ", "x")],
  ])("leaves the card alone with %s", (_name, edits) => {
    const result = apply([finding({ edits })]);
    expect(result.sections).toEqual(sections);
    expect(result.unresolved.map(({ reason }) => reason)).toEqual(["no_match"]);
  });

  test("rejects an edit that breaks a formula or empties the card", () => {
    const reasons = (find: string, replace: string) =>
      apply([finding({ edits: edit(find, replace) })]).unresolved.map(
        ({ reason }) => reason,
      );
    expect(reasons("$a > 0$", "$\\frac{a$")).toEqual(["broken"]);
    expect(reasons(sections[1].body, " ")).toEqual(["broken"]);
  });

  test("gives the free words to false statements first", () => {
    const gap = finding({ edits: edit("If", "If, as is known,") });
    const wrong = finding({
      kind: "false",
      edits: edit("*so*", "*so* for real $a$"),
    });
    const used = countSectionWords(sections);
    const result = apply([gap, wrong], used + 4);
    expect(result.applied).toEqual([wrong]);
    expect(result.unresolved).toEqual([{ finding: gap, reason: "too_long" }]);
    expect(apply([gap, wrong], null).applied).toHaveLength(2);
  });

  test("a lesson above the limit still accepts edits that add nothing", () => {
    const same = finding({ edits: edit("*so*", "*true*") });
    const longer = finding({ edits: edit("If", "If and only if") });
    const result = apply([same, longer], 1);
    expect(result.applied).toEqual([same]);
    expect(result.unresolved[0].reason).toBe("too_long");
  });
});

const withNotes = (cards: Omit<StoredCards, "corrections">): StoredCards => ({
  ...cards,
  corrections: [],
});
const bodyOf = (cards: StoredCards, card: number) =>
  toSections(cards)[card].body;

// The responses of the live run on commit 4007e39, in which a correct lesson
// failed because its corrections had 690 words and the limit was 678.
describe("with the recorded lessons", () => {
  const draft = withNotes(absoluteValue.draft);
  const lesson = {
    concept: {
      title: "Absolute Value",
      summary: "s",
      level: "middle" as const,
    },
    prerequisites: [],
    objective: "o",
    earlierObjectives: [],
  };
  const report = (...findings: Finding[]): TaskOutput<"verifyCards"> => ({
    checklist: {
      terms: [{ term: "t", card: 1, status: "explained" }],
      claims: [{ claim: "c", card: 1, status: "proved" }],
    },
    findings,
  });
  /** The rejected corrections, as one edit for each section. */
  const recorded = absoluteValue.rejected.map(
    ({ card, problem, replacement }) =>
      finding({ card, problem, edits: edit(bodyOf(draft, card), replacement) }),
  );
  const unusable = () =>
    new LlmOutputError("rewriteSections", "test", ["too long"]);
  const words = (cards: StoredCards) => countSectionWords(toSections(cards));

  let logs: ReturnType<typeof spyOn>[];
  beforeEach(() => {
    logs = [spyOn(console, "warn"), spyOn(console, "info")].map((log) =>
      log.mockImplementation(() => {}),
    );
  });
  afterEach(() => logs.forEach((log) => log.mockRestore()));

  test("the recorded corrections together are over the limit", () => {
    expect(sectionLimit(draft)).toBe(678);
    const all = applyFindings(toSections(draft), recorded, {
      prerequisites: [],
      maxWords: null,
    });
    expect(countSectionWords(all.sections)).toBe(690);
  });

  test("the lesson keeps the corrections that fit and does not fail", async () => {
    const { run, inputs } = script({
      verifyCards: [report(...recorded)],
      rewriteSections: [unusable()],
    });
    const result = (await correctCards(lesson, draft, run))!;
    expect(words(result)).toBeLessThanOrEqual(678);
    const kept = result.corrections.length;
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(recorded.length);
    expect(inputs("rewriteSections")[0].problems).toHaveLength(
      recorded.length - kept,
    );
    expect(logs[0]).toHaveBeenCalledWith(
      expect.stringContaining("Skipped corrections: section"),
    );
  });

  test("a rewrite closes the gaps that did not fit", async () => {
    const { run, inputs } = script({ verifyCards: [report(...recorded)] });
    const rewriting = (async (task: never, input: never) => {
      if (task !== "rewriteSections") {
        return run(task, input);
      }
      const { problems } = input as { problems: { card: number }[] };
      return { sections: problems.map(({ card }) => ({ card, body: "new" })) };
    }) as typeof run;
    const result = (await correctCards(lesson, draft, rewriting))!;
    expect(result.corrections).toHaveLength(recorded.length);
    expect(toSections(result).some(({ body }) => body === "new")).toBe(true);
    expect(inputs("verifyCards")[0].spareWords).toBe(678 - 651);
  });

  test("a false statement is fixed even beyond the limit", async () => {
    const long = finding({
      card: 2,
      kind: "false",
      blocks: false,
      edits: edit("But $5$ and $-3$", `${"word ".repeat(40)}But $5$ and $-3$`),
    });
    const { run } = script({
      verifyCards: [report(long)],
      rewriteSections: [unusable()],
    });
    const result = (await correctCards(lesson, draft, run))!;
    expect(words(result)).toBe(651 + 40);
    expect(result.corrections).toEqual([{ section: 2, problem: "problem" }]);
  });

  test("only a false statement that nothing could fix fails the lesson", async () => {
    const noEdit = finding({ card: 2, kind: "false", problem: "wrong sign" });
    const failing = script({
      verifyCards: [report(noEdit)],
      rewriteSections: [unusable()],
    });
    const error = await correctCards(lesson, draft, failing.run).catch(
      (e) => e,
    );
    expect(error.message).toContain("section 2 (no_match): wrong sign");

    const gap = script({
      verifyCards: [report({ ...noEdit, kind: "unlabelled" })],
      rewriteSections: [unusable()],
    });
    expect(await correctCards(lesson, draft, gap.run)).toEqual(draft);
  });

  test("a false claim in the checklist counts without a finding", async () => {
    const output = report();
    output.checklist.claims.push({ claim: "x", card: 3, status: "false" });
    const { run, inputs } = script({
      verifyCards: [output],
      rewriteSections: [{ sections: [{ card: 3, body: "true now" }] }],
    });
    const result = (await correctCards(lesson, draft, run))!;
    expect(bodyOf(result, 3)).toBe("true now");
    expect(inputs("rewriteSections")[0].problems[0].subject).toBe("x");
  });

  test("the polish that the live run asked for changes nothing", async () => {
    // From its checklist: words that the introduction uses before card 1 or 3
    // explains them, a definition without a failing case, and school words.
    const { run, calls } = script({
      verifyCards: [
        report(
          ...[
            "number",
            "absolute value",
            "$\\lvert x \\rvert$",
            "solution",
          ].map((subject) =>
            finding({ card: 0, kind: "explained_later", subject }),
          ),
          finding({ kind: "no_failing_case", subject: "positive number" }),
          finding({ kind: "undefined", subject: "negative", blocks: false }),
          finding({ kind: "undefined", subject: "sign", blocks: false }),
          finding({ subject: "construction of the reals", blocks: false }),
        ),
      ],
    });
    expect(await correctCards(lesson, draft, run)).toEqual(draft);
    expect(calls).toHaveLength(1);
    expect(logs[1]).toHaveBeenCalledTimes(8);
  });

  test("the real gaps in the Hilbert lesson are closed by small edits", async () => {
    const corrected = withNotes(hilbertSpace.corrected);
    // Takes the labels out again that the verifier had added to this card.
    const gaps = [
      [
        "($\\sum_k 1/k$ diverges, stated without proof from calculus)",
        "($\\sum_k 1/k$ diverges)",
      ],
      [
        "converge to $\\le M$ (stated without proof, order-completeness of $\\mathbb{R}$).",
        "converge to $\\le M$.",
      ],
      [
        "Under entrywise operations, scalar multiples and sums stay",
        "Sums stay",
      ],
    ];
    const without = gaps.reduce(
      (text, [full, short]) => {
        expect(text.split(full)).toHaveLength(2);
        return text.replace(full, () => short);
      },
      bodyOf(corrected, 3),
    );
    const before: StoredCards = {
      ...corrected,
      cards: corrected.cards.map((card, i) =>
        i === 2 ? { ...card, body: without } : card,
      ),
    };
    const { run, calls } = script({
      verifyCards: [
        report(
          ...gaps.map(([full, short]) =>
            finding({ card: 3, edits: edit(short, full) }),
          ),
        ),
      ],
    });
    const result = (await correctCards(
      { ...lesson, prerequisites: ["Inner Product", "Complete Metric Space"] },
      before,
      run,
    ))!;
    expect(result.cards).toEqual(corrected.cards);
    expect(result.corrections).toHaveLength(3);
    expect(words(result)).toBeLessThanOrEqual(sectionLimit(before));
    expect(calls).toHaveLength(1);
  });

  test("stops before a rewrite when the job was replaced", async () => {
    const { run, calls } = script({ verifyCards: [report(...recorded)] });
    expect(
      await correctCards(lesson, draft, run, async () => false),
    ).toBeNull();
    expect(calls).toHaveLength(1);
  });
});
