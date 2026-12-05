import { describe, expect, it } from "vitest";
import { getDayWindow } from "@/lib/competition/schedule";
import { Competition } from "@/models/Competition";
import { CompetitionParticipant } from "@/models/CompetitionParticipant";
import { submitAnswer } from "@/services/quiz.service";
import { getPreviousDayReview } from "@/services/review.service";
import { correctFor, createRunningCompetition, createUser, dayMiddle, joinComp, setNow, wrongFor } from "../helpers/fixtures";

async function setup() {
  const comp = await createRunningCompetition({ startOffsetDays: -2, durationDays: 4 });
  const user = await createUser();
  await joinComp(comp, user._id);
  return { comp, user };
}

describe("Previous day's answer + explanation on the dashboard", () => {
  it("is shown from the next calendar day, with the participant's own pick", async () => {
    const { comp, user } = await setup();
    setNow(dayMiddle(comp, 1));
    await submitAnswer({ userId: user._id, optionId: wrongFor(1), at: dayMiddle(comp, 1) });

    // Same day, even after the 6 PM close: still hidden (operators may still fix the key).
    expect(await getPreviousDayReview(user._id, dayMiddle(comp, 1))).toBeNull();
    const evening = new Date(getDayWindow(comp, 1).closesAt.getTime() + 60 * 60 * 1000);
    expect(await getPreviousDayReview(user._id, evening)).toBeNull();

    const review = await getPreviousDayReview(user._id, dayMiddle(comp, 2));
    expect(review).toMatchObject({
      dayNumber: 1,
      questionText: "Question for day 1?",
      correctOptionIds: [correctFor(1)],
      selectedOptionIds: [wrongFor(1)],
      answered: true,
      explanation: `Because ${correctFor(1)} is right on day 1.`,
    });
  });

  it("shows the answer for a missed day too", async () => {
    const { comp, user } = await setup();
    expect(await getPreviousDayReview(user._id, dayMiddle(comp, 3))).toMatchObject({ dayNumber: 2, answered: false, selectedOptionIds: [] });
  });

  it("is never shown to non-participants or before day 2", async () => {
    const { comp, user } = await setup();
    expect(await getPreviousDayReview(user._id, dayMiddle(comp, 1))).toBeNull();
    const outsider = await createUser();
    expect(await getPreviousDayReview(outsider._id, dayMiddle(comp, 2))).toBeNull();
  });

  it("is withheld for a day the participant may still answer as a make-up", async () => {
    const { comp, user } = await setup();
    await CompetitionParticipant.updateOne({ competitionId: comp._id, userId: user._id }, { $set: { makeupDays: [2] } });
    expect(await getPreviousDayReview(user._id, dayMiddle(comp, 3))).toBeNull();
  });

  it("is withheld in RANDOM mode, where bank questions recur for others on later days", async () => {
    const { comp, user } = await setup();
    await Competition.updateOne({ _id: comp._id }, { $set: { questionMode: "RANDOM" } });
    expect(await getPreviousDayReview(user._id, dayMiddle(comp, 3))).toBeNull();
  });
});
