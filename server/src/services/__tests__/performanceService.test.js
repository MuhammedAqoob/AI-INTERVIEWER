const { recordAnswer, recordSession, snapshot, sessionContribution } = require('../performanceService');
const { INTERVIEW_TYPES } = require('../../constants/interviewTypes');

jest.mock('../../config/database', () => ({
  userPerformanceAggregate: {
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  interviewAnswer: { findMany: jest.fn() },
  interviewSession: { findUnique: jest.fn() },
  user: { findMany: jest.fn() },
}));

jest.mock('../../lib/redis/cache', () => ({
  getJSON: jest.fn(),
  setJSON: jest.fn(),
  del: jest.fn(),
  delByPattern: jest.fn(),
}));

const prisma = require('../../config/database');
const cache = require('../../lib/redis/cache');

const blankAggregate = () => ({
  userId: 1,
  coreSums: {},
  coreCounts: {},
  resumeHighScores: {},
  totalAnswers: 0,
});

describe('leaderboard cache invalidation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.userPerformanceAggregate.findUnique.mockResolvedValue(blankAggregate());
    prisma.userPerformanceAggregate.updateMany.mockResolvedValue({ count: 1 });
    cache.delByPattern.mockResolvedValue(undefined);
  });

  test('deletes all leaderboard:* caches after a performance update', async () => {
    await recordAnswer(1, INTERVIEW_TYPES.HR, { communication: 80, adaptability: 70 });

    expect(cache.delByPattern).toHaveBeenCalledWith('leaderboard:global:*');
  });

  test('still persists the answer in PostgreSQL even when invalidation is a no-op', async () => {
    await recordAnswer(1, INTERVIEW_TYPES.HR, { communication: 80, adaptability: 70 });

    expect(prisma.userPerformanceAggregate.updateMany).toHaveBeenCalledTimes(1);
  });

  test('does not throw when Redis is unavailable during invalidation', async () => {
    cache.delByPattern.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(recordAnswer(1, INTERVIEW_TYPES.HR, { communication: 80 })).resolves.toBeDefined();
  });

  test('retries a revision conflict so a concurrent update is not lost', async () => {
    prisma.userPerformanceAggregate.findUnique
      .mockResolvedValueOnce({ ...blankAggregate(), revision: 0 })
      .mockResolvedValueOnce({ ...blankAggregate(), revision: 1, coreSums: { communication: 70 }, coreCounts: { communication: 1 }, totalAnswers: 1 });
    prisma.userPerformanceAggregate.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });

    const result = await recordAnswer(1, INTERVIEW_TYPES.HR, { communication: 80 });

    expect(prisma.userPerformanceAggregate.updateMany).toHaveBeenCalledTimes(2);
    expect(prisma.userPerformanceAggregate.updateMany.mock.calls[1][0].data.coreSums.communication).toBe(73.5);
    expect(result.totalAnswers).toBe(2);
  });
});

describe('performanceService.recordSession', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.userPerformanceAggregate.findUnique.mockResolvedValue(blankAggregate());
    prisma.userPerformanceAggregate.updateMany.mockResolvedValue({ count: 1 });
  });

  test('contributes one sample per criterion using session average for evidenced criteria only', async () => {
    const result = await recordSession(1, INTERVIEW_TYPES.HR, [
      { communication: 60, adaptability: 60 },
      { communication: 100 }, // adaptability not assessed this turn
    ]);

    expect(result.coreSums.communication).toBe(80);
    expect(result.coreCounts.communication).toBe(1);
    expect(result.coreSums.adaptability).toBe(60);
    expect(result.coreCounts.adaptability).toBe(1);
    expect(result.coreSums.teamworkCollaboration).toBe(0);
    expect(result.coreCounts.teamworkCollaboration).toBe(0);
    expect(result.totalAnswers).toBe(2);
  });

  test('uses EMA so recent completed sessions have stronger influence', async () => {
    prisma.userPerformanceAggregate.findUnique
      .mockResolvedValueOnce({ ...blankAggregate(), coreSums: { communication: 70 }, coreCounts: { communication: 1 } })
      .mockResolvedValueOnce({ ...blankAggregate(), coreSums: { communication: 77 }, coreCounts: { communication: 1 } });

    const afterNinety = await recordSession(1, INTERVIEW_TYPES.HR, [{ communication: 90 }]);
    const afterNinetyFive = await recordSession(1, INTERVIEW_TYPES.HR, [{ communication: 95 }]);

    expect(afterNinety.coreSums.communication).toBe(77);
    expect(afterNinety.coreCounts.communication).toBe(1);
    expect(afterNinetyFive.coreSums.communication).toBe(83.3);
    expect(afterNinetyFive.coreCounts.communication).toBe(1);
  });

  test('records resume as its own isolated category (no bonus into other categories)', async () => {
    const result = await recordSession(1, INTERVIEW_TYPES.RESUME, [
      { projectOwnership: 40, technicalUnderstanding: 30 },
      { projectOwnership: 90, technicalUnderstanding: 70 },
    ]);

    expect(result.coreSums.projectOwnership).toBe(65);
    expect(result.coreCounts.projectOwnership).toBe(1);
    expect(result.coreSums.technicalUnderstanding).toBe(50);
    expect(result.coreCounts.communication).toBe(0);
    expect(result.totalAnswers).toBe(2);
  });

  test('invalidates the leaderboard cache after a non-transactional update', async () => {
    cache.delByPattern.mockResolvedValue(undefined);
    await recordSession(1, INTERVIEW_TYPES.HR, [{ communication: 80 }]);

    expect(cache.delByPattern).toHaveBeenCalledWith('leaderboard:global:*');
  });
});

describe('performanceService.snapshot', () => {
  test('averages only evidenced criteria and keeps non-evidenced as null', () => {
    const result = snapshot({
      coreSums: { communication: 60.5, adaptability: 80 },
      coreCounts: { communication: 1, adaptability: 1 },
      resumeHighScores: {},
      totalAnswers: 1,
    });

    expect(result.criteriaCovered).toBe(2);
    expect(result.criterionScores.communication).toBeCloseTo(60.5);
    expect(result.criterionScores.teamworkCollaboration).toBeNull();
    expect(result.averageScore).toBeCloseTo(70.25);
    expect(result.categoryScores.HR).toBeCloseTo(70.25);
    expect(result.categoryScores.TECHNICAL).toBeNull();
    expect(result.categoryScores.RESUME).toBeNull();
  });

  test('returns zero average and null categories when nothing is covered', () => {
    const result = snapshot({ coreSums: {}, coreCounts: {}, resumeHighScores: {}, totalAnswers: 0 });

    expect(result.criteriaCovered).toBe(0);
    expect(result.averageScore).toBe(0);
    expect(result.categoryScores.TECHNICAL).toBeNull();
    expect(result.categoryScores.HR).toBeNull();
    expect(result.categoryScores.APTITUDE).toBeNull();
    expect(result.categoryScores.RESUME).toBeNull();
  });
});

describe('performanceService.sessionContribution', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.interviewAnswer.findMany.mockResolvedValue([]);
  });

  test('returns a positive contribution when the session raised the overall score', async () => {
    prisma.userPerformanceAggregate.findUnique.mockResolvedValue({
      coreSums: { communication: 75 },
      coreCounts: { communication: 1 },
      resumeHighScores: {},
      totalAnswers: 4,
    });
    prisma.interviewSession.findUnique.mockResolvedValue({ id: 's2' });
    // Remaining session (s1) averaged 60; current aggregate includes s2 and is 75.
    prisma.interviewAnswer.findMany.mockResolvedValue([
      { sessionId: 's1', analytics: { communication: 60 }, createdAt: '2026-01-01', session: { interviewType: INTERVIEW_TYPES.HR, endedAt: '2026-01-01' } },
      { sessionId: 's1', analytics: { communication: 60 }, createdAt: '2026-01-01', session: { interviewType: INTERVIEW_TYPES.HR, endedAt: '2026-01-01' } },
    ]);

    const result = await sessionContribution(1, 's2');

    expect(result.contribution).toBeCloseTo(15);
    expect(result.averageScore).toBeCloseTo(75);
    expect(result.withoutSession).toBeCloseTo(60);
  });

  test('returns a negative contribution when the session dragged the score down', async () => {
    prisma.userPerformanceAggregate.findUnique.mockResolvedValue({
      coreSums: { communication: 50 },
      coreCounts: { communication: 1 },
      resumeHighScores: {},
      totalAnswers: 4,
    });
    prisma.interviewSession.findUnique.mockResolvedValue({ id: 's2' });
    prisma.interviewAnswer.findMany.mockResolvedValue([
      { sessionId: 's1', analytics: { communication: 70 }, createdAt: '2026-01-01', session: { interviewType: INTERVIEW_TYPES.HR, endedAt: '2026-01-01' } },
      { sessionId: 's1', analytics: { communication: 70 }, createdAt: '2026-01-01', session: { interviewType: INTERVIEW_TYPES.HR, endedAt: '2026-01-01' } },
    ]);

    const result = await sessionContribution(1, 's2');

    expect(result.contribution).toBeCloseTo(-20);
    expect(result.averageScore).toBeCloseTo(50);
    expect(result.withoutSession).toBeCloseTo(70);
  });

  test('zeroes the baseline when the session is the only contributor', async () => {
    prisma.userPerformanceAggregate.findUnique.mockResolvedValue({
      coreSums: { communication: 90 },
      coreCounts: { communication: 1 },
      resumeHighScores: {},
      totalAnswers: 2,
    });
    prisma.interviewSession.findUnique.mockResolvedValue({ id: 's1' });
    prisma.interviewAnswer.findMany.mockResolvedValue([]);

    const result = await sessionContribution(1, 's1');

    expect(result.averageScore).toBeCloseTo(90);
    expect(result.withoutSession).toBe(0);
    expect(result.contribution).toBeCloseTo(90);
  });
});
