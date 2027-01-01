import { describe, expect, test } from "bun:test";
import {
  availableCards,
  firstCard,
  type FsrsCard,
  fromStoredCard,
  planReview,
  rateCard,
  REVIEW_GRADES,
  toStoredCard,
} from "@/domain/review";

const LA = "America/Los_Angeles";
const DAY = 24 * 3600 * 1000;
const NOW = new Date("2027-01-15T20:00:00Z");
const after = (days: number) => new Date(NOW.getTime() + days * DAY);

/** A card that was last reviewed 10 days ago and is due in `days` days. */
const due = async (days: number, reviewed = -10) => ({
  name: `due ${days}`,
  card: {
    ...(await firstCard("c", after(reviewed))),
    dueAt: after(days),
  } as FsrsCard,
});

describe("cards", () => {
  test("mastery is the first review, so the card is due on a later day", async () => {
    const card = await firstCard("c", NOW);
    expect(card.reps).toBe(1);
    expect(card.lastReviewAt).toEqual(NOW);
    expect(card.dueAt.getTime()).toBeGreaterThan(after(1).getTime());
    expect(availableCards([{ card }], NOW, LA)).toEqual({ cards: [], due: 0 });
  });

  test("survives JSON", async () => {
    const card = await firstCard("c", NOW);
    expect(
      fromStoredCard(JSON.parse(JSON.stringify(toStoredCard(card)))),
    ).toEqual(card);
  });

  test("a better grade means a later review, and never the same day", async () => {
    const card = await firstCard("c", NOW);
    const dates = await Promise.all(
      REVIEW_GRADES.map(async (grade) =>
        (await rateCard(card, grade, after(5))).dueAt.getTime(),
      ),
    );
    expect(dates.toSorted((a, b) => a - b)).toEqual(dates);
    expect(dates[0]).toBeGreaterThanOrEqual(after(6).getTime());
  });
});

describe("a review session", () => {
  test("takes the due cards first, at most five", async () => {
    const cards = await Promise.all([3, -1, -2, 0, -3, -4, -5].map((d) => due(d)));
    const { next, total } = planReview(cards, 0, NOW, LA);
    expect(next?.name).toBe("due -5");
    expect(total).toBe(5);
    expect(planReview(cards, 5, NOW, LA).next).toBeNull();
  });

  test("fills up with early cards, so that it can keep the streak", async () => {
    const cards = await Promise.all([9, 4, 6, 8].map((d) => due(d)));
    expect(planReview(cards, 0, NOW, LA)).toMatchObject({
      next: { name: "due 4" },
      total: 3,
    });
    expect(planReview(cards.slice(0, 1), 0, NOW, LA).total).toBe(1);
  });

  test("a card that was reviewed today does not come back", async () => {
    const cards = [await due(-1), await due(-2, 0)];
    expect(availableCards(cards, NOW, LA)).toMatchObject({
      cards: [{ name: "due -1" }],
      due: 1,
    });
    expect(planReview(cards, 1, NOW, LA)).toMatchObject({
      next: { name: "due -1" },
      total: 2,
    });
  });

  test("a card is due for the whole learning day", async () => {
    const cards = [await due(0.5)];
    expect(availableCards(cards, NOW, LA).due).toBe(1);
    expect(availableCards([await due(1)], NOW, LA).due).toBe(0);
  });

  test("has nothing without a card", () => {
    expect(planReview([], 0, NOW, LA)).toEqual({ next: null, total: 0 });
  });
});
