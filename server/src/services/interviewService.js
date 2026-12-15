const prisma = require('../config/database');
const questionProvider = require('./questionProvider');
const ai = require('./ai');
const performanceService = require('./performanceService');
const { INTERVIEW_TYPES, BRANCH_REQUIRED_TYPES } = require('../constants/interviewTypes');
const { getStrategy } = require('./interviewStrategy');
const interviewStateService = require('./interviewState');
const AppError = require('../utils/AppError');
const { randomUUID } = require('crypto');

const processing = new Set();
const DAY_LIMIT = 5;
const MAX_SESSIONS = Number.parseInt(process.env.MAX_SESSIONS_PER_USER, 10) || 15;
const answerClaimTtl = () => Number.parseInt(process.env.ANSWER_CLAIM_TTL_MS, 10) || 90000;

function today() { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); }
function sessionMetrics(answers, interviewType) {
  const keys = getStrategy(interviewType).analytics;
  const values = [];
  let samples = 0;
  for (const answer of answers || []) {
    const analytics = answer.analytics || {};
    const assessed = keys.filter((key) => Number.isFinite(Number(analytics[key])));
    if (assessed.length > 0) samples += 1;
    for (const key of assessed) values.push(Number(analytics[key]));
  }
  return { overallAverage: values.length ? Math.round(values.reduce((sum, v) => sum + v, 0) / values.length * 100) / 100 : 0, turnCount: (answers || []).length, analyticsSamples: samples };
}
function evidenceSummary(answers, interviewType) {
  const criteria = getStrategy(interviewType).criteria;
  const counts = Object.fromEntries(criteria.map((c) => [c.key, 0]));
  for (const answer of answers || []) {
    const analytics = answer.analytics || {};
    for (const c of criteria) if (analytics[c.key] != null && analytics[c.key] !== '') counts[c.key] += 1;
  }
  return {
    covered: criteria.filter((c) => counts[c.key] > 0).map((c) => ({ key: c.key, label: c.label, evidenceCount: counts[c.key] })),
    uncovered: criteria.filter((c) => counts[c.key] === 0).map((c) => ({ key: c.key, label: c.label })),
  };
}
function serialize(session, includeAnswers = false, forList = false) {
  const metrics = sessionMetrics(session.answers, session.interviewType);
  const base = { id: session.id, sessionId: session.id, interviewType: session.interviewType, branch: session.branch, status: session.status, questionLimit: session.questionLimit, currentQuestionNumber: session.currentQuestionNumber, difficulty: session.currentDifficulty, startedAt: session.startedAt, endedAt: session.endedAt, pausedAt: session.pausedAt || null, accumulatedPauseMs: Number.isFinite(session.accumulatedPauseMs) ? session.accumulatedPauseMs : 0, totalQuestions: session.answers?.length || 0, overallAverage: metrics.overallAverage, turnCount: metrics.turnCount, analyticsSamples: metrics.analyticsSamples };
  // Legacy compatibility: sessions paused before pause-tracking migration have no pausedAt.
  // Their historical pause duration cannot be recovered; do not treat as known-zero.
  if (session.status === 'PAUSED' && !session.pausedAt) base.pauseDurationUnknown = true;
  if (!forList) {
    base.currentQuestion = session.currentQuestion;
    base.rollingSummary = session.rollingSummary;
    base.resumeSummary = session.resumeSummary;
  }
  if (includeAnswers) base.answers = (session.answers || []).map((a) => ({ ...a, analytics: a.analytics || {} }));
  return base;
}
async function claimDailyStart(userId) {
  const date = today();
  const usage = await prisma.dailyInterviewUsage.upsert({ where: { userId_date: { userId, date } }, create: { userId, date, interviewsStarted: 1 }, update: { interviewsStarted: { increment: 1 } } });
  if (usage.interviewsStarted > DAY_LIMIT) { await prisma.dailyInterviewUsage.update({ where: { id: usage.id }, data: { interviewsStarted: { decrement: 1 } } }); throw new AppError('Daily interview limit reached (5). Please return tomorrow.', 429); }
}
async function createSession(userId, input, firstQuestion, resumeSummary, openingQuestion) {
  await claimDailyStart(userId);
  const sessionCount = await prisma.interviewSession.count({ where: { userId } });
  if (sessionCount >= MAX_SESSIONS) throw new AppError(`You have reached the maximum of ${MAX_SESSIONS} interview sessions. Please delete an old session from your history before starting a new one.`, 400);
  const interviewState = interviewStateService.initialStateForSession(input.interviewType, { firstQuestion });
  return prisma.interviewSession.create({ data: { userId, interviewType: input.interviewType, branch: input.branch || null, questionLimit: input.questionLimit, currentQuestion: firstQuestion, currentDifficulty: firstQuestion.difficulty, interviewState, resumeSummary: resumeSummary || null, openingQuestionContent: openingQuestion?.content || null, openingQuestionDifficulty: openingQuestion?.difficulty || null } });
}
async function getUsedOpeningQuestions(userId, interviewType, branch) {
  const where = { userId, interviewType, status: 'COMPLETED', openingQuestionContent: { not: null } };
  if (BRANCH_REQUIRED_TYPES.includes(interviewType)) where.branch = branch;
  else where.branch = null;
  const rows = await prisma.interviewSession.findMany({ where, select: { openingQuestionContent: true }, distinct: ['openingQuestionContent'] });
  return rows.map((r) => r.openingQuestionContent).filter(Boolean);
}

async function startInterview(userId, input) {
  if (input.interviewType === INTERVIEW_TYPES.RESUME) throw new AppError('Resume interviews require a file upload.', 400);
  const usedContents = await getUsedOpeningQuestions(userId, input.interviewType, input.branch || null);
  const firstQuestion = await questionProvider.getRandomQuestion(input.branch, input.interviewType, usedContents);
  return serialize(await createSession(userId, input, firstQuestion, null, firstQuestion));
}
async function startResumeInterview(userId, input) {
  const firstQuestion = await ai.generateFirstQuestion({ interviewType: INTERVIEW_TYPES.RESUME, difficulty: 'EASY', resumeSummary: input.resumeSummary });
  return serialize(await createSession(userId, { ...input, interviewType: INTERVIEW_TYPES.RESUME }, firstQuestion, input.resumeSummary));
}

async function retakeInterview(userId, sessionId) {
  const original = await owned(userId, sessionId);
  if (original.status === 'COMPLETED') throw new AppError('Cannot retake a completed interview. Completed sessions are already scored.', 400);
  if (original.status !== 'ACTIVE' && original.status !== 'PAUSED') throw new AppError('Only active or paused interviews can be retaken.', 400);
  if (original.interviewType === INTERVIEW_TYPES.RESUME) throw new AppError('Resume interviews generate new AI questions on retake. Use start-resume instead.', 400);
  if (!original.openingQuestionContent) throw new AppError('This session does not have a trackable opening question for retake.', 400);
  const firstQuestion = { content: original.openingQuestionContent, difficulty: original.openingQuestionDifficulty || 'EASY' };
  const input = { interviewType: original.interviewType, branch: original.branch, questionLimit: original.questionLimit };
  return serialize(await createSession(userId, input, firstQuestion, null, firstQuestion));
}

async function owned(userId, sessionId, includeAnswers = false) {
  const session = await prisma.interviewSession.findUnique({ where: { id: sessionId }, include: includeAnswers ? { answers: { orderBy: { questionNumber: 'asc' } } } : undefined });
  if (!session) throw new AppError('Interview session not found.', 404);
  if (session.userId !== userId) throw new AppError('Unauthorized access to interview session.', 403);
  return session;
}
async function claimAnswer(userId, session) {
  const token = randomUUID();
  const staleBefore = new Date(Date.now() - answerClaimTtl());
  const claim = await prisma.interviewSession.updateMany({
    where: {
      id: session.id,
      userId,
      status: 'ACTIVE',
      currentQuestionNumber: session.currentQuestionNumber,
      revision: session.revision || 0,
      OR: [{ answerClaimToken: null }, { answerClaimedAt: { lte: staleBefore } }],
    },
    data: { answerClaimToken: token, answerClaimedAt: new Date(), revision: { increment: 1 } },
  });
  if (claim.count !== 1) throw new AppError('This interview question is already being processed or has changed. Please refresh and try again.', 409);
  return { token, revision: (session.revision || 0) + 1 };
}

async function releaseAnswerClaim(sessionId, token) {
  await prisma.interviewSession.updateMany({
    where: { id: sessionId, answerClaimToken: token },
    data: { answerClaimToken: null, answerClaimedAt: null, revision: { increment: 1 } },
  });
}

async function submitAnswer(userId, { sessionId, answer }) {
  if (processing.has(sessionId)) throw new AppError('Answer is already being processed.', 409);
  processing.add(sessionId);
  let claim;
  try {
    const session = await owned(userId, sessionId, true);
    if (session.status !== 'ACTIVE' || !session.currentQuestion) throw new AppError('This interview is not active.', 409);
    claim = await claimAnswer(userId, session);
    await performanceService.ensureAggregate(userId);
    const normalizedState = interviewStateService.normalizeState(session.interviewType, session.interviewState);
    const criteriaEvidence = evidenceSummary(session.answers, session.interviewType);
    const interviewStateForAi = session.interviewType === 'HR'
      ? { hrPlan: interviewStateService.buildHrPlan(normalizedState, session.currentQuestionNumber, session.questionLimit) }
      : { state: normalizedState, resumeSummary: session.resumeSummary || undefined };
    const turn = await ai.generateInterviewTurn({ interviewType: session.interviewType, branch: session.branch, questionNumber: session.currentQuestionNumber, questionLimit: session.questionLimit, difficulty: session.currentDifficulty, rollingSummary: session.rollingSummary, currentQuestion: session.currentQuestion.content, candidateAnswer: answer, interviewState: interviewStateForAi, criteriaEvidence });
    const isFinal = session.currentQuestionNumber >= session.questionLimit;
    const nextState = session.interviewType === 'HR'
      ? interviewStateService.transitionHrState(normalizedState, { currentQuestion: session.currentQuestion.content, aiMeta: turn.interviewState, hasNextQuestion: !isFinal, nextQuestionContent: turn.nextQuestion && turn.nextQuestion.content })
      : interviewStateService.normalizeState(session.interviewType, { ...normalizedState, askedQuestions: [...((normalizedState.askedQuestions) || []), session.currentQuestion.content, ...(turn.nextQuestion && turn.nextQuestion.content ? [turn.nextQuestion.content] : [])].slice(-20) });
    const [savedAnswer, updated] = await prisma.$transaction(async (tx) => {
      const saved = await tx.interviewAnswer.create({ data: { sessionId, questionNumber: session.currentQuestionNumber, question: session.currentQuestion.content, userAnswer: answer, betterAnswer: turn.betterAnswer, difficulty: session.currentDifficulty, analytics: turn.analytics } });
      const sessionUpdate = await tx.interviewSession.updateMany({
        where: { id: sessionId, userId, status: 'ACTIVE', currentQuestionNumber: session.currentQuestionNumber, revision: claim.revision, answerClaimToken: claim.token },
        data: isFinal
          ? { status: 'COMPLETED', endedAt: new Date(), currentQuestion: null, rollingSummary: turn.updatedSummary, interviewState: nextState, answerClaimToken: null, answerClaimedAt: null, revision: { increment: 1 } }
          : { rollingSummary: turn.updatedSummary, interviewState: nextState, currentQuestionNumber: { increment: 1 }, currentQuestion: turn.nextQuestion, currentDifficulty: turn.nextQuestion.difficulty, answerClaimToken: null, answerClaimedAt: null, revision: { increment: 1 } },
      });
      if (sessionUpdate.count !== 1) throw new AppError('Interview session changed while this answer was being processed.', 409);
      const updated = await tx.interviewSession.findUnique({ where: { id: sessionId } });
      if (isFinal) {
        await performanceService.recordSession(userId, session.interviewType, [...session.answers.map((a) => a.analytics), saved.analytics], tx);
      }
      return [saved, updated];
    });
    claim = null;
    await performanceService.invalidateLeaderboard();
    const responseFinal = isFinal ? serialize({ ...updated, answers: [...session.answers, savedAnswer] }) : null;
    const closingMessage = isFinal ? (typeof turn.closingMessage === 'string' && turn.closingMessage.trim() ? turn.closingMessage.trim() : turn.betterAnswer) : null;
    return { answer: savedAnswer, betterAnswer: turn.betterAnswer, closingMessage, analytics: turn.analytics, nextQuestion: updated.currentQuestion, interviewEnded: isFinal, status: updated.status, questionNumber: session.currentQuestionNumber, questionLimit: session.questionLimit, finalEvaluation: responseFinal };
  } catch (error) {
    if (claim) await releaseAnswerClaim(sessionId, claim.token).catch(() => undefined);
    throw error;
  } finally { processing.delete(sessionId); }
}
function pauseDeltaMs(pausedAt, now = Date.now()) {
  if (!pausedAt) return 0;
  const started = pausedAt instanceof Date ? pausedAt.getTime() : new Date(pausedAt).getTime();
  if (!Number.isFinite(started)) return 0;
  return Math.max(0, now - started);
}

async function pause(userId, sessionId) {
  const session = await owned(userId, sessionId, true);
  if (session.status === 'PAUSED') {
    return serialize(session, true);
  }
  if (session.status !== 'ACTIVE') {
    throw new AppError('Only active interviews can be paused.', 409);
  }
  const now = new Date();
  const result = await prisma.interviewSession.updateMany({
    where: { id: sessionId, userId, status: 'ACTIVE', revision: session.revision || 0, answerClaimToken: null, pausedAt: null },
    data: { status: 'PAUSED', pausedAt: now, revision: { increment: 1 } },
  });
  if (result.count !== 1) throw new AppError('Interview state changed or an answer is being processed.', 409);
  return serialize(await owned(userId, sessionId, true), true);
}

async function resume(userId, sessionId) {
  const session = await owned(userId, sessionId, true);
  if (session.status === 'ACTIVE') {
    return serialize(session, true);
  }
  if (session.status !== 'PAUSED') {
    throw new AppError('Only paused interviews can be continued.', 409);
  }
  const now = Date.now();
  const updated = await prisma.$transaction(async (tx) => {
    const current = await tx.interviewSession.findUnique({ where: { id: sessionId } });
    if (!current || current.userId !== userId) throw new AppError('Interview session not found.', 404);
    if (current.status === 'ACTIVE') return current;
    if (current.status !== 'PAUSED') throw new AppError('Only paused interviews can be continued.', 409);
    if (current.answerClaimToken) throw new AppError('Interview state changed. Please refresh and try again.', 409);

    // Legacy paused sessions (pre-migration) have pausedAt=null; duration cannot be recovered.
    if (!current.pausedAt) {
      const result = await tx.interviewSession.updateMany({
        where: { id: sessionId, userId, status: 'PAUSED', revision: current.revision || 0, pausedAt: null, answerClaimToken: null },
        data: { status: 'ACTIVE', pausedAt: null, revision: { increment: 1 } },
      });
      if (result.count !== 1) throw new AppError('Interview state changed. Please refresh and try again.', 409);
      return tx.interviewSession.findUnique({ where: { id: sessionId } });
    }

    const delta = pauseDeltaMs(current.pausedAt, now);
    const nextAccumulated = (Number(current.accumulatedPauseMs) || 0) + delta;
    const result = await tx.interviewSession.updateMany({
      where: { id: sessionId, userId, status: 'PAUSED', revision: current.revision || 0, pausedAt: current.pausedAt, answerClaimToken: null },
      data: { status: 'ACTIVE', pausedAt: null, accumulatedPauseMs: nextAccumulated, revision: { increment: 1 } },
    });
    if (result.count !== 1) throw new AppError('Interview state changed. Please refresh and try again.', 409);
    return tx.interviewSession.findUnique({ where: { id: sessionId } });
  });
  return serialize(await owned(userId, updated.id, true), true);
}

async function endSession(userId, sessionId) {
  const session = await owned(userId, sessionId, true);
  if (session.status === 'COMPLETED') {
    return serialize(session, true);
  }
  if (session.status !== 'ACTIVE' && session.status !== 'PAUSED') {
    throw new AppError('Only active or paused interviews can be completed.', 409);
  }
  const now = Date.now();
  const updated = await prisma.$transaction(async (tx) => {
    const current = await tx.interviewSession.findUnique({ where: { id: sessionId }, include: { answers: { orderBy: { questionNumber: 'asc' } } } });
    if (!current || current.userId !== userId) throw new AppError('Interview session not found.', 404);
    if (current.status === 'COMPLETED') return current;
    if (current.status !== 'ACTIVE' && current.status !== 'PAUSED') throw new AppError('Only active or paused interviews can be completed.', 409);
    if (current.answerClaimToken) throw new AppError('Interview state changed or an answer is being processed.', 409);

    let data;
    if (current.status === 'PAUSED' && current.pausedAt) {
      const delta = pauseDeltaMs(current.pausedAt, now);
      data = {
        status: 'COMPLETED',
        endedAt: new Date(),
        currentQuestion: null,
        pausedAt: null,
        accumulatedPauseMs: (Number(current.accumulatedPauseMs) || 0) + delta,
        revision: { increment: 1 },
      };
    } else {
      // ACTIVE, or legacy PAUSED with unknown pause duration (pausedAt null) - cannot recover history.
      data = { status: 'COMPLETED', endedAt: new Date(), currentQuestion: null, pausedAt: null, revision: { increment: 1 } };
    }

    const where = current.status === 'PAUSED' && current.pausedAt
      ? { id: sessionId, userId, status: 'PAUSED', revision: current.revision || 0, pausedAt: current.pausedAt, answerClaimToken: null }
      : { id: sessionId, userId, status: current.status, revision: current.revision || 0, answerClaimToken: null };

    const result = await tx.interviewSession.updateMany({ where, data });
    if (result.count !== 1) throw new AppError('Interview state changed or an answer is being processed.', 409);

    const answers = current.answers || [];
    if (answers.length) {
      await performanceService.recordSession(userId, current.interviewType, answers.map((a) => a.analytics), tx);
    }
    return { ...(await tx.interviewSession.findUnique({ where: { id: sessionId } })), answers };
  });
  await performanceService.invalidateLeaderboard();
  return serialize(updated, true);
}

async function getSessionById(userId, id) {
  const session = await owned(userId, id, true);
  const result = serialize(session, true);
  if (session.status === 'COMPLETED') {
    result.scoreContribution = await performanceService.sessionContribution(userId, id);
  }
  return result;
}
async function getSessionsForUser(userId) {
  const rows = await prisma.interviewSession.findMany({
    where: { userId },
    select: {
      id: true,
      interviewType: true,
      branch: true,
      status: true,
      questionLimit: true,
      currentQuestionNumber: true,
      currentDifficulty: true,
      startedAt: true,
      endedAt: true,
      answers: { select: { analytics: true } },
    },
    orderBy: { updatedAt: 'desc' },
  });
  return rows.map((s) => serialize(s, false, true));
}
async function getHistory(userId) { return getSessionsForUser(userId); }
async function deleteSession(userId, id) { await owned(userId, id); await prisma.interviewSession.delete({ where: { id } }); return { sessionId: id, deleted: true }; }
module.exports = { startInterview, startResumeInterview, retakeInterview, submitAnswer, pause, resume, endSession, getSessionById, getSessionDetails: getSessionById, getSessionsForUser, getHistory, deleteSession };

