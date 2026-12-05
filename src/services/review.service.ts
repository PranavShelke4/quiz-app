import type { Types } from "mongoose";
import { getDayWindow } from "@/lib/competition/schedule";
import { connectDb } from "@/lib/db/mongoose";
import { correctIdsOf, selectedIdsOf } from "@/lib/quiz/scoring";
import { now } from "@/lib/time/clock";
import { localDateInZone } from "@/lib/time/zoned";
import type { OptionId } from "@/lib/validation/quiz";
import type { ICompetition } from "@/models/Competition";
import { CompetitionParticipant } from "@/models/CompetitionParticipant";
import { DailyAnswer } from "@/models/DailyAnswer";
import { Question } from "@/models/Question";
import { QuizAttempt } from "@/models/QuizAttempt";
import { pendingMakeupDays } from "@/services/attempt.service";
import { clockFor, getCurrentCompetition } from "@/services/competition.service";
import { questionForParticipant } from "@/services/pool.service";

/** The answer key + explanation of one past day, for the participant who was given it. */
export interface DayReviewDTO {
  dayNumber: number;
  questionText: string;
  options: { id: OptionId; text: string }[];
  correctOptionIds: OptionId[];
  explanation: string;
  /** Empty when the participant missed the day. */
  selectedOptionIds: OptionId[];
  answered: boolean;
}

/**
 * The latest day whose answer may be shown while the competition runs: the newest quiz day
 * dated BEFORE today's calendar date (competition timezone). Waiting for the next day, not
 * just the evening close, leaves operators time to correct a wrong answer key first.
 */
export function lastReviewableDay(comp: ICompetition, at: Date): number {
  const clock = clockFor(comp, at);
  const today = localDateInZone(at, comp.timezone);
  for (let d = clock.lastClosedDay; d >= 1; d--) {
    if (getDayWindow(comp, d).localDate < today) return d;
  }
  return 0;
}

/**
 * Yesterday's question with its correct answer and explanation (null when there is nothing
 * to show). Withheld in RANDOM mode, where another participant may still be given the same
 * bank question on a later day, and for a day this participant may still answer as a make-up.
 */
export async function getPreviousDayReview(userId: Types.ObjectId, at: Date = now()): Promise<DayReviewDTO | null> {
  await connectDb();
  const comp = await getCurrentCompetition(at);
  if (!comp || comp.questionMode === "RANDOM") return null;
  const day = lastReviewableDay(comp, at);
  if (day < 1) return null;

  const participant = await CompetitionParticipant.findOne({ competitionId: comp._id, userId }).select("makeupDays").lean();
  if (!participant) return null;
  if (pendingMakeupDays(participant, day + 1).includes(day)) return null;

  const [answer, attempt] = await Promise.all([
    DailyAnswer.findOne({ competitionId: comp._id, userId, dayNumber: day }).lean(),
    QuizAttempt.findOne({ competitionId: comp._id, userId, dayNumber: day }).select("questionId").lean(),
  ]);
  // The version this participant answered / was shown, else the one they would have been given.
  const questionId = answer?.questionId ?? attempt?.questionId ?? null;
  const question = questionId ? await Question.findById(questionId).lean() : await questionForParticipant(comp, day, userId);
  if (!question || question.status !== "PUBLISHED") return null;

  const answered = answer?.status === "ANSWERED";
  return {
    dayNumber: day,
    questionText: question.questionText,
    options: question.options.map((o) => ({ id: o.id, text: o.text })),
    correctOptionIds: correctIdsOf(question) as OptionId[],
    explanation: question.explanation,
    selectedOptionIds: answered ? (selectedIdsOf(answer) as OptionId[]) : [],
    answered,
  };
}
