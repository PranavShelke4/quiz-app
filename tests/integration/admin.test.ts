import { describe, expect, it } from "vitest";
import { POST as competitionActions } from "@/app/api/admin/competitions/[id]/actions/route";
import { PATCH as updateCompetitionRoute, DELETE as deleteCompetitionRoute } from "@/app/api/admin/competitions/[id]/route";
import { POST as createCompetitionRoute } from "@/app/api/admin/competitions/route";
import { GET as exportAnswersRoute } from "@/app/api/admin/answers/export/route";
import { POST as leaderboardAction } from "@/app/api/admin/leaderboard/route";
import { POST as correctionRoute } from "@/app/api/admin/questions/[id]/correction/route";
import { PATCH as updateQuestionRoute } from "@/app/api/admin/questions/[id]/route";
import { POST as importRoute } from "@/app/api/admin/questions/import/route";
import { POST as createQuestionRoute } from "@/app/api/admin/questions/route";
import { GET as leaderboardRoute } from "@/app/api/leaderboard/route";
import { POST as startAttemptRoute } from "@/app/api/quiz/attempt/start/route";
import { POST as submitRoute } from "@/app/api/quiz/submit/route";
import { ANTICHEAT_DEFAULTS } from "@/lib/quiz/anticheat-config";
import { AnswerCorrection } from "@/models/AnswerCorrection";
import { AuditLog } from "@/models/AuditLog";
import { Competition } from "@/models/Competition";
import { CompetitionParticipant } from "@/models/CompetitionParticipant";
import { DailyAnswer } from "@/models/DailyAnswer";
import { Question } from "@/models/Question";
import { QuizAttempt } from "@/models/QuizAttempt";
import { call, correctFor, createRunningCompetition, createUser, dayMiddle, joinComp, sessionCookieFor, setNow, wrongFor } from "../helpers/fixtures";

async function adminCookie() {
  const admin = await createUser({ role: "ADMIN", name: "Admin" });
  return sessionCookieFor(admin._id, "ADMIN");
}

function csvFor(days: number[], extra = "") {
  const header = "dayNumber,question,optionA,optionB,optionC,optionD,correctOption,category,difficulty,points";
  return [header, ...days.map((d) => `${d},Question number ${d}?,Alpha ${d},Beta ${d},Gamma ${d},Delta ${d},B,Science,EASY,`), extra].filter(Boolean).join("\n");
}

describe("Admin: competition + question workflow", () => {
  it("creates a draft, imports questions all-or-nothing, and publishes", async () => {
    const cookie = await adminCookie();
    const created = await call(createCompetitionRoute, {
      cookie,
      body: {
        name: "October Daily Challenge",
        startLocalDate: "2030-10-01",
        timezone: "Asia/Kolkata",
        durationDays: 3,
        scoring: { pointsPerCorrectAnswer: 1, negativeMarking: false, negativePoints: 0 },
        tieBreakers: ["CORRECT_ANSWERS_DESC"],
        leaderboardRevealMode: "AUTOMATIC",
        registrationOpen: true,
        rules: [],
      },
    });
    expect(created.status).toBe(200);
    const id = created.json.data.id as string;
    expect(created.json.data).toMatchObject({ status: "DRAFT", startsAt: "2030-09-30T18:30:00.000Z", endsAt: "2030-10-03T18:30:00.000Z" });

    // Invalid file: nothing is imported.
    const bad = await call(importRoute, { cookie, body: { competitionId: id, csv: csvFor([1, 2], "9,Bad?,a,b,c,d,Z,,,"), dryRun: false } });
    expect(bad.json.error?.code).toBe("IMPORT_INVALID");
    expect(bad.json.error?.details).toMatchObject({ totalRows: 3, validRows: 2, errorRows: 1 });
    expect(await Question.countDocuments({ competitionId: id })).toBe(0);

    // Dry run then import.
    const dry = await call(importRoute, { cookie, body: { competitionId: id, csv: csvFor([1, 2, 3]), dryRun: true } });
    expect(dry.json.data).toMatchObject({ totalRows: 3, validRows: 3, errorRows: 0, imported: 0 });
    const real = await call(importRoute, { cookie, body: { competitionId: id, csv: csvFor([1, 2, 3]), dryRun: false, publish: true } });
    expect(real.json.data.imported).toBe(3);

    const publish = await call(competitionActions, { cookie, params: { id }, body: { action: "publish" } });
    expect(publish.json.data.status).toBe("SCHEDULED");
    expect(await AuditLog.countDocuments({ action: { $in: ["COMPETITION_CREATED", "QUESTIONS_IMPORTED", "COMPETITION_PUBLISHED"] } })).toBe(3);
  });

  it("refuses dangerous edits after start, but allows extending duration and editing today's question", async () => {
    const cookie = await adminCookie();
    const comp = await createRunningCompetition({ startOffsetDays: -1, durationDays: 3 });
    const id = String(comp._id);
    setNow(dayMiddle(comp, 2));

    // Start date and scoring remain locked after start.
    const lockedStart = await call(updateCompetitionRoute, { cookie, method: "PATCH", params: { id }, body: { startLocalDate: "2030-01-01" } });
    expect(lockedStart.json.error?.code).toBe("COMPETITION_LOCKED");

    // Cannot shrink duration below an already-opened day (day 2 has already opened).
    const shrinkBad = await call(updateCompetitionRoute, { cookie, method: "PATCH", params: { id }, body: { durationDays: 1 } });
    expect(shrinkBad.json.error?.code).toBe("COMPETITION_LOCKED");

    // Extending duration after start succeeds and allows adding questions for the new days.
    const extended = await call(updateCompetitionRoute, { cookie, method: "PATCH", params: { id }, body: { durationDays: 10 } });
    expect(extended.status).toBe(200);
    expect(extended.json.data.durationDays).toBe(10);
    const addedDay10 = await call(createQuestionRoute, {
      cookie,
      body: {
        competitionId: id,
        dayNumber: 10,
        questionText: "Added day 10 question?",
        options: [{ id: "A", text: "Yes" }, { id: "B", text: "No" }],
        correctOptionIds: ["A"],
      },
    });
    expect(addedDay10.status).toBe(200);

    const ok = await call(updateCompetitionRoute, { cookie, method: "PATCH", params: { id }, body: { name: "Renamed" } });
    expect(ok.json.data.name).toBe("Renamed");

    // Past day (day 1) remains locked against direct edits.
    const past = await Question.findOne({ competitionId: comp._id, dayNumber: 1 }).lean();
    const pastEdit = await call(updateQuestionRoute, { cookie, method: "PATCH", params: { id: String(past!._id) }, body: { correctOptionId: "D" } });
    expect(pastEdit.json.error?.code).toBe("QUESTION_LOCKED");
  });

  it("edits today's question options & correct answer directly and rescores existing answers", async () => {
    const comp = await createRunningCompetition({ startOffsetDays: -1, durationDays: 3 });
    const player = await createUser();
    await joinComp(comp, player._id);
    setNow(dayMiddle(comp, 2));
    const pc = await sessionCookieFor(player._id);

    // Player picks what is currently the wrong option ("A" while day 2's key is "B").
    await call(submitRoute, { cookie: pc, body: { optionId: wrongFor(2) } });
    expect((await CompetitionParticipant.findOne({ userId: player._id }).lean())!.totalScore).toBe(0);

    // Admin edits today's (day 2) question text, options, and correct answer directly.
    const admin = await adminCookie();
    const todayQ = await Question.findOne({ competitionId: comp._id, dayNumber: 2 }).lean();
    const edited = await call(updateQuestionRoute, {
      cookie: admin,
      method: "PATCH",
      params: { id: String(todayQ!._id) },
      body: {
        questionText: "Updated today's question?",
        options: [
          { id: "A", text: "Updated A" },
          { id: "B", text: "Updated B" },
          { id: "C", text: "Updated C" },
        ],
        correctOptionIds: [wrongFor(2)],
      },
    });
    expect(edited.status).toBe(200);
    expect(edited.json.data.questionText).toBe("Updated today's question?");
    expect(edited.json.data.options).toHaveLength(3);
    expect(edited.json.data.correctOptionIds).toEqual([wrongFor(2)]);

    // Existing answer and participant stats are automatically recalculated.
    expect(await DailyAnswer.findOne({ userId: player._id, dayNumber: 2 }).lean()).toMatchObject({ isCorrect: true, score: 1 });
    expect((await CompetitionParticipant.findOne({ userId: player._id }).lean())!.totalScore).toBe(1);

    // Today's opened question cannot be moved to another day.
    const move = await call(updateQuestionRoute, { cookie: admin, method: "PATCH", params: { id: String(todayQ!._id) }, body: { dayNumber: 3 } });
    expect(move.json.error?.code).toBe("QUESTION_LOCKED");
  });

  it("syncs optionOrder on in-progress timed attempts when today's options are edited", async () => {
    const comp = await createRunningCompetition({ startOffsetDays: -1, durationDays: 3 });
    await Competition.updateOne({ _id: comp._id }, { $set: { antiCheat: { ...ANTICHEAT_DEFAULTS, shuffleOptions: true, lockOnLeave: false } } });
    const player = await createUser();
    await joinComp(comp, player._id);
    setNow(dayMiddle(comp, 2));
    const pc = await sessionCookieFor(player._id);

    const started = await call(startAttemptRoute, { cookie: pc, body: {} });
    expect(started.status).toBe(200);

    const admin = await adminCookie();
    const todayQ = await Question.findOne({ competitionId: comp._id, dayNumber: 2 }).lean();
    const edited = await call(updateQuestionRoute, {
      cookie: admin,
      method: "PATCH",
      params: { id: String(todayQ!._id) },
      body: {
        options: [
          { id: "A", text: "Opt A" },
          { id: "B", text: "Opt B" },
          { id: "C", text: "Opt C" },
          { id: "D", text: "Opt D" },
          { id: "E", text: "Opt E" },
        ],
        correctOptionIds: ["E"],
      },
    });
    expect(edited.status).toBe(200);
    const attempt = await QuizAttempt.findOne({ competitionId: comp._id, userId: player._id, dayNumber: 2 }).lean();
    expect(attempt!.optionOrder).toHaveLength(5);
    expect(attempt!.optionOrder).toContain("E");
  });

  it("extending duration on a completed competition reopens it as active", async () => {
    const comp = await createRunningCompetition({ startOffsetDays: -2, durationDays: 2 });
    const player = await createUser();
    await joinComp(comp, player._id);
    setNow(new Date(comp.endDate.getTime() + 60_000));
    await call(leaderboardRoute, { cookie: await sessionCookieFor(player._id) });
    expect(await Competition.findById(comp._id).lean()).toMatchObject({ status: "COMPLETED", leaderboardRevealed: true });

    const admin = await adminCookie();
    const extended = await call(updateCompetitionRoute, { cookie: admin, method: "PATCH", params: { id: String(comp._id) }, body: { durationDays: 5 } });
    expect(extended.status).toBe(200);
    expect(extended.json.data).toMatchObject({ status: "ACTIVE", durationDays: 5, leaderboardRevealed: false, finalizedAt: null });
  });

  it("controlled correction recalculates scores and records who/why/old/new", async () => {
    const cookie = await adminCookie();
    const comp = await createRunningCompetition({ startOffsetDays: -1, durationDays: 3 });
    const player = await createUser();
    await joinComp(comp, player._id);
    const pc = await sessionCookieFor(player._id);
    setNow(dayMiddle(comp, 1));
    await call(submitRoute, { cookie: pc, body: { optionId: wrongFor(1) } });
    expect((await CompetitionParticipant.findOne({ userId: player._id }).lean())!.totalScore).toBe(0);

    const q = await Question.findOne({ competitionId: comp._id, dayNumber: 1 }).lean();
    const res = await call(correctionRoute, {
      cookie,
      params: { id: String(q!._id) },
      body: { newCorrectOptionId: wrongFor(1), reason: "Option text was ambiguous; accepted answer updated." },
    });
    expect(res.json.data).toMatchObject({ affectedAnswers: 1, affectedParticipants: 1 });
    expect(await DailyAnswer.findOne({ userId: player._id, dayNumber: 1 }).lean()).toMatchObject({ isCorrect: true, score: 1 });
    expect((await CompetitionParticipant.findOne({ userId: player._id }).lean())!.totalScore).toBe(1);
    const record = await AnswerCorrection.findOne({ questionId: q!._id }).lean();
    expect(record).toMatchObject({ oldValue: { correctOptionId: correctFor(1) }, newValue: { correctOptionId: wrongFor(1) } });
    expect(await AuditLog.exists({ action: "ANSWER_CORRECTED" })).toBeTruthy();
  });

  it("manual reveal: hidden until an admin reveals after the end; hide/reveal are audited", async () => {
    const comp = await createRunningCompetition({ startOffsetDays: -1, durationDays: 2, revealMode: "MANUAL" });
    const player = await createUser();
    await joinComp(comp, player._id);
    const pc = await sessionCookieFor(player._id);
    setNow(dayMiddle(comp, 1));
    await call(submitRoute, { cookie: pc, body: { optionId: correctFor(1) } });

    setNow(new Date(comp.endDate.getTime() + 5 * 60_000));
    expect((await call(leaderboardRoute, { cookie: pc })).json.error?.code).toBe("LEADERBOARD_LOCKED");
    expect((await Competition.findById(comp._id).lean())!.finalizedAt).toBeTruthy(); // frozen even before reveal

    // Admin sessions idle out after 2h, so sign the admin in at the (simulated) current time.
    const cookie = await adminCookie();
    await call(leaderboardAction, { cookie, body: { competitionId: String(comp._id), action: "reveal" } });
    const revealed = await call(leaderboardRoute, { cookie: pc });
    expect(revealed.json.data.me).toMatchObject({ rank: 1, score: 1, missed: 1 });

    await call(leaderboardAction, { cookie, body: { competitionId: String(comp._id), action: "hide" } });
    expect((await call(leaderboardRoute, { cookie: pc })).json.error?.code).toBe("LEADERBOARD_LOCKED");
    expect(await AuditLog.countDocuments({ action: { $in: ["LEADERBOARD_REVEALED", "LEADERBOARD_HIDDEN"] } })).toBe(2);
  });

  it("exports answers as CSV (server-side, permission checked, formula-safe)", async () => {
    const comp = await createRunningCompetition({ startOffsetDays: -1, durationDays: 2 });
    const player = await createUser({ name: "=cmd|' /C calc'!A0" });
    await joinComp(comp, player._id);
    setNow(dayMiddle(comp, 2));
    await call(submitRoute, { cookie: await sessionCookieFor(player._id), body: { optionId: correctFor(2) } });
    // Created after moving the clock: ADMIN sessions have a short idle lifetime.
    const cookie = await adminCookie();
    const res = await call(exportAnswersRoute, { cookie, url: `/api/admin/answers/export?competitionId=${comp._id}` });
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.text).toContain("User,Email,Competition,Day");
    expect(res.text).toContain("'=cmd");
    expect(res.text).toContain("Correct");
  });

  it("deletes a competition and cascades deletion of all questions, participants, answers, and corrections", async () => {
    const cookie = await adminCookie();
    const comp = await createRunningCompetition({ startOffsetDays: -1, durationDays: 2 });
    const player = await createUser();
    await joinComp(comp, player._id);
    const pc = await sessionCookieFor(player._id);
    setNow(dayMiddle(comp, 1));
    await call(submitRoute, { cookie: pc, body: { optionId: correctFor(1) } });

    expect(await Question.countDocuments({ competitionId: comp._id })).toBeGreaterThan(0);
    expect(await CompetitionParticipant.countDocuments({ competitionId: comp._id })).toBeGreaterThan(0);
    expect(await DailyAnswer.countDocuments({ competitionId: comp._id })).toBeGreaterThan(0);

    const res = await call(deleteCompetitionRoute, {
      cookie,
      method: "DELETE",
      params: { id: String(comp._id) },
      body: { confirmName: comp.name },
    });
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({ deleted: true });

    expect(await Competition.findById(comp._id)).toBeNull();
    expect(await Question.countDocuments({ competitionId: comp._id })).toBe(0);
    expect(await CompetitionParticipant.countDocuments({ competitionId: comp._id })).toBe(0);
    expect(await DailyAnswer.countDocuments({ competitionId: comp._id })).toBe(0);
    expect(await AuditLog.exists({ action: "COMPETITION_DELETED", targetId: String(comp._id) })).toBeTruthy();
  });
});
