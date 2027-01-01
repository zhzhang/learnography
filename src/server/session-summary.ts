import { type Db, getDb } from "../db/client";
import { getLearner } from "../db/queries/lessons";
import {
  type FinishedSession,
  getFinishedSession,
  getMastery,
  listStreakDays,
} from "../db/queries/motivation";
import { LEARNER_ID } from "../domain/constants";
import { learningDay } from "../domain/day";
import type { Mastery } from "../domain/mastery";
import { freezeNews, type StreakView, viewStreak } from "../domain/streak";
import { clock, type Overrides } from "./lessons";

/** What a completed session did for the streak. */
export type SessionSummary = {
  streak: StreakView;
  freezes: { used: number; earned: boolean };
  /** Null for a review. */
  mastery: Mastery | null;
};

export async function loadSummary(
  db: Db,
  session: {
    lesson: { id: string; conceptId: string } | null;
    /** The day for which the session counts. */
    localDate: string;
  },
  now: Date,
): Promise<SessionSummary> {
  const { lesson, localDate } = session;
  const [{ timezone }, days, mastery] = await Promise.all([
    getLearner(db, LEARNER_ID),
    listStreakDays(db, LEARNER_ID),
    lesson ? getMastery(db, LEARNER_ID, lesson.conceptId) : null,
  ]);
  return {
    streak: viewStreak(days, learningDay(now, timezone)),
    freezes: freezeNews(days, localDate),
    mastery,
  };
}

/** The session-complete screen. Null when the session is still open. */
export async function loadFinishedSession(
  sessionId: string,
  { db = getDb(), now = clock }: Overrides = {},
): Promise<(FinishedSession & { summary: SessionSummary }) | null> {
  const session = await getFinishedSession(db, LEARNER_ID, sessionId);
  return (
    session && { ...session, summary: await loadSummary(db, session, now()) }
  );
}
