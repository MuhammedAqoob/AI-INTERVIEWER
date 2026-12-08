const { buildInterviewTurnPrompt } = require('../promptBuilder');

describe('promptBuilder HR dynamic state', () => {
  test('includes backend HR plan and requests interviewState metadata for non-final HR turn', () => {
    const { systemPrompt, userPrompt } = buildInterviewTurnPrompt({
      interviewType: 'HR',
      branch: null,
      questionNumber: 2,
      questionLimit: 5,
      difficulty: 'MEDIUM',
      rollingSummary: 'summary',
      currentQuestion: 'Tell me about a conflict.',
      candidateAnswer: 'We disagreed but resolved it.',
      interviewState: {
        hrPlan: {
          currentCompetency: { key: 'conflict_resolution', label: 'Conflict resolution' },
          followUpUsed: false,
          canFollowUp: true,
          coveredCompetencies: ['Communication'],
          remainingCompetencies: [{ key: 'teamwork', label: 'Teamwork and collaboration' }],
          remainingTurns: 3,
          askedQuestionHistory: ['Tell me about yourself.', 'Tell me about a conflict.'],
        },
      },
    });

    expect(systemPrompt).toMatch(/HR DYNAMIC STATE/);
    expect(systemPrompt).toMatch(/Current competency: Conflict resolution/);
    expect(systemPrompt).toMatch(/You MAY ask at most ONE follow-up/);
    expect(systemPrompt).toMatch(/"interviewState"/);
    expect(systemPrompt).toMatch(/follow_up" \| "next_competency/);
    const parsed = JSON.parse(userPrompt);
    expect(parsed.hrInterviewState.currentCompetency.key).toBe('conflict_resolution');
    expect(parsed.hrInterviewState.canFollowUp).toBe(true);
  });

  test('forbids follow-up when backend says follow-up already used', () => {
    const { systemPrompt } = buildInterviewTurnPrompt({
      interviewType: 'HR',
      branch: null,
      questionNumber: 3,
      questionLimit: 5,
      difficulty: 'MEDIUM',
      rollingSummary: '',
      currentQuestion: 'What was the impact?',
      candidateAnswer: 'It improved delivery.',
      interviewState: {
        hrPlan: {
          currentCompetency: { key: 'conflictResolutionProblemSolving', label: 'Conflict Resolution and Problem Solving' },
          followUpUsed: true,
          canFollowUp: false,
          coveredCompetencies: ['Communication'],
          remainingCompetencies: [{ key: 'teamworkCollaboration', label: 'Teamwork and Collaboration' }],
          remainingTurns: 2,
          askedQuestionHistory: [],
        },
      },
    });

    expect(systemPrompt).toMatch(/You MUST NOT follow up now/);
    expect(systemPrompt).toMatch(/A follow-up was already used for this criterion/);
    expect(systemPrompt).toMatch(/Current competency: Conflict Resolution and Problem Solving/);
  });

  test('does not include HR interviewState metadata for non-HR prompts', () => {
    const { systemPrompt, userPrompt } = buildInterviewTurnPrompt({
      interviewType: 'TECHNICAL',
      branch: 'COMPUTER_SCIENCE',
      questionNumber: 1,
      questionLimit: 5,
      difficulty: 'EASY',
      rollingSummary: '',
      currentQuestion: 'What is a variable?',
      candidateAnswer: 'A named storage location.',
      interviewState: { state: { coveredAreas: [] } },
    });
    expect(systemPrompt).not.toMatch(/HR DYNAMIC STATE/);
    expect(systemPrompt).toMatch(/TECHNICAL STRATEGY/);
    const parsed = JSON.parse(userPrompt);
    expect(parsed.hrInterviewState).toBeUndefined();
  });
});
