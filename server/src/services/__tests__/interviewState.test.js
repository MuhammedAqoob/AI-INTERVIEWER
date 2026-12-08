const interviewState = require('../interviewState');

describe('interviewState HR transitions', () => {
  test('normalizes unknown HR state safely', () => {
    expect(interviewState.normalizeState('HR', null)).toEqual({
      version: 1,
      type: 'HR',
      coveredCompetencies: [],
      currentCompetency: null,
      followUpUsed: false,
      askedQuestionHistory: [],
    });
  });

  test('allows one follow-up then closes competency', () => {
    const base = {
      coveredCompetencies: [],
      currentCompetency: 'teamworkCollaboration',
      followUpUsed: false,
      askedQuestionHistory: ['Tell me about a team challenge.'],
    };
    const afterFollowUp = interviewState.transitionHrState(base, {
      currentQuestion: 'Tell me about a team challenge.',
      aiMeta: { action: 'follow_up', competency: 'teamworkCollaboration', followUpUsed: true },
      hasNextQuestion: true,
      nextQuestionContent: 'What was your specific role in that situation?',
    });
    expect(afterFollowUp.currentCompetency).toBe('teamworkCollaboration');
    expect(afterFollowUp.followUpUsed).toBe(true);
    expect(afterFollowUp.coveredCompetencies).toEqual([]);

    const afterSecond = interviewState.transitionHrState(afterFollowUp, {
      currentQuestion: 'What was your specific role in that situation?',
      aiMeta: { action: 'follow_up', competency: 'teamworkCollaboration', followUpUsed: true },
      hasNextQuestion: true,
      nextQuestionContent: 'How do you handle conflicting priorities?',
    });
    expect(afterFollowUp.followUpUsed).toBe(true);
    expect(afterSecond.currentCompetency).not.toBe('teamworkCollaboration');
    expect(afterSecond.followUpUsed).toBe(false);
    expect(afterSecond.coveredCompetencies).toContain('teamworkCollaboration');
  });

  test('switches to a different competency when no follow-up is needed', () => {
    const next = interviewState.transitionHrState({
      coveredCompetencies: ['communication'],
      currentCompetency: 'teamworkCollaboration',
      followUpUsed: false,
      askedQuestionHistory: [],
    }, {
      currentQuestion: 'Tell me about teamwork.',
      aiMeta: { action: 'next_competency', competency: 'adaptability' },
      hasNextQuestion: true,
      nextQuestionContent: 'Tell me about a time you had to adapt quickly.',
    });
    expect(next.coveredCompetencies).toEqual(['communication', 'teamworkCollaboration']);
    expect(next.currentCompetency).toBe('adaptability');
    expect(next.followUpUsed).toBe(false);
  });

  test('buildHrPlan exposes canFollowUp=false when follow-up already used', () => {
    const plan = interviewState.buildHrPlan({
      coveredCompetencies: ['communication'],
      currentCompetency: 'teamworkCollaboration',
      followUpUsed: true,
      askedQuestionHistory: [],
    }, 2, 5);
    expect(plan.canFollowUp).toBe(false);
    expect(plan.currentCompetency.key).toBe('teamworkCollaboration');
    expect(plan.remainingTurns).toBe(3);
  });
});
