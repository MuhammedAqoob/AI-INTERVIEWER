const { normalizeAnalytics, getStrategy } = require('../interviewStrategy');

describe('interviewStrategy (sparse criteria)', () => {
  test('normalizes a sparse subset of assessed criteria', () => {
    expect(normalizeAnalytics('HR', { communication: 82, adaptability: 70.4 })).toEqual({ communication: 82, adaptability: 70 });
  });

  test('rejects unknown criterion keys', () => {
    expect(() => normalizeAnalytics('HR', { communication: 80, leadership: 50 })).toThrow(/unknown criterion/);
  });

  test('rejects missing/empty analytics', () => {
    expect(() => normalizeAnalytics('HR', {})).toThrow(/at least one assessed criterion/);
    expect(() => normalizeAnalytics('HR', null)).toThrow(/must be an object/);
  });

  test('rejects out-of-range or null values', () => {
    expect(() => normalizeAnalytics('TECHNICAL', { technicalKnowledge: 101 })).toThrow(/Invalid analytics value/);
    expect(() => normalizeAnalytics('TECHNICAL', { technicalKnowledge: null })).toThrow(/Invalid analytics value/);
  });

  test('exposes 5 criteria per type including isolated resume criteria', () => {
    expect(getStrategy('HR').analytics).toHaveLength(5);
    expect(getStrategy('TECHNICAL').analytics).toContain('problemSolving');
    expect(getStrategy('APTITUDE').analytics).toContain('problemSolvingApproach');
    expect(getStrategy('RESUME').analytics).toContain('resumeProblemSolving');
    expect(getStrategy('RESUME').analytics).not.toContain('communication');
  });
});
