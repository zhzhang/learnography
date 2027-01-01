import { countWords } from "../llm/tasks/shared";
import type { Finding } from "../llm/tasks/verify-cards";
import { validateRichText } from "../llm/validate";
import { checkBodyVisuals } from "./visual";
import { normalizeName } from "./graph";
import type { Section } from "./lesson";

export type SkipReason = "optional" | "no_match" | "broken" | "too_long";
export type SkippedFinding = { finding: Finding; reason: SkipReason };

export type Corrected = {
  sections: Section[];
  applied: Finding[];
  /** Left as it is, because the reader loses little. */
  optional: Finding[];
  /** Required, but the edits cannot be used. */
  unresolved: SkippedFinding[];
};

// "Cauchy sequences" names the prerequisite "Cauchy Sequence".
const comparable = (name: string) => normalizeName(name).replace(/s$/, "");

/**
 * Whether a finding must be fixed. The verifier judges what blocks the reader,
 * but a false statement always counts, and polish never does.
 */
export function isRequired(
  { kind, subject, blocks }: Finding,
  prerequisites: string[],
): boolean {
  switch (kind) {
    case "false":
      return true;
    case "undefined":
      return (
        blocks &&
        !prerequisites.some((name) => comparable(name) === comparable(subject))
      );
    case "unlabelled":
      return blocks;
    case "explained_later":
    case "no_failing_case":
      return false;
  }
}

export const countSectionWords = (sections: Section[]): number =>
  sections.reduce(
    (sum, { title, body }) => sum + countWords(`${title} ${body}`),
    0,
  );

/** Applies edits that each match exactly once. Spacing may differ. */
function applyEdits(body: string, edits: Finding["edits"]): string | null {
  let result = body;
  for (const { find, replace } of edits) {
    const words = find.split(/\s+/).filter(Boolean);
    const pattern = words
      .map((word) => word.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&"))
      .join("\\s+");
    const matches = pattern
      ? [...result.matchAll(new RegExp(pattern, "g"))]
      : [];
    if (matches.length !== 1) {
      return null;
    }
    const [match] = matches;
    result =
      result.slice(0, match.index) +
      replace.trim() +
      result.slice(match.index + match[0].length);
  }
  return edits.length > 0 ? result : null;
}

/**
 * Applies the findings that must be fixed. False statements come first, so that
 * they get the free words. An edit may pass the limit only when it makes the
 * lesson no longer than it was, or when `maxWords` is null.
 */
export function applyFindings(
  original: Section[],
  findings: Finding[],
  {
    prerequisites,
    maxWords,
  }: { prerequisites: string[]; maxWords: number | null },
): Corrected {
  const sections = [...original];
  const required = findings.filter((f) => isRequired(f, prerequisites));
  const applied: Finding[] = [];
  const unresolved: SkippedFinding[] = [];

  const tryToApply = (finding: Finding): SkipReason | null => {
    const section = sections[finding.card];
    const body = applyEdits(section.body, finding.edits);
    if (body === null) {
      return "no_match";
    }
    if (
      !body.trim() ||
      validateRichText(body).length > 0 ||
      checkBodyVisuals(body, "card").length > 0
    ) {
      return "broken";
    }
    const before = countSectionWords(sections);
    const after = before + countWords(body) - countWords(section.body);
    if (maxWords !== null && after > maxWords && after > before) {
      return "too_long";
    }
    sections[finding.card] = { ...section, body };
    return null;
  };

  for (const finding of [
    ...required.filter(({ kind }) => kind === "false"),
    ...required.filter(({ kind }) => kind !== "false"),
  ]) {
    const reason = tryToApply(finding);
    if (reason) {
      unresolved.push({ finding, reason });
    } else {
      applied.push(finding);
    }
  }
  return {
    sections,
    applied,
    optional: findings.filter((f) => !isRequired(f, prerequisites)),
    unresolved,
  };
}
