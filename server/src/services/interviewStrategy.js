const { INTERVIEW_TYPES } = require('../constants/interviewTypes');

const DEFINITIONS = {
  [INTERVIEW_TYPES.HR]: [
    { key: 'communication', label: 'Communication', description: 'Clarity, structure, listening, and how well ideas are expressed.' },
    { key: 'teamworkCollaboration', label: 'Teamwork & Collaboration', description: 'Working with others, supporting teammates, and shared ownership.' },
    { key: 'conflictResolutionProblemSolving', label: 'Conflict Resolution & Problem-Solving', description: 'Handling disagreements, resolving issues, and reasoning through people problems.' },
    { key: 'adaptability', label: 'Adaptability', description: 'Adjusting to change, uncertainty, feedback, or new constraints.' },
    { key: 'ownershipInitiative', label: 'Ownership & Initiative', description: 'Taking responsibility, acting proactively, and following through.' },
  ],
  [INTERVIEW_TYPES.TECHNICAL]: [
    { key: 'technicalKnowledge', label: 'Technical Knowledge', description: 'Understanding of relevant concepts, tools, and fundamentals.' },
    { key: 'technicalCorrectness', label: 'Technical Correctness', description: 'Accuracy of explanations, facts, and technical claims.' },
    { key: 'problemSolving', label: 'Problem-Solving', description: 'Breaking down problems and reasoning toward a solution.' },
    { key: 'practicalApplication', label: 'Practical Application', description: 'Applying knowledge to real scenarios, implementation, and constraints.' },
    { key: 'criticalThinkingTradeoffs', label: 'Critical Thinking & Trade-offs', description: 'Evaluating options, trade-offs, edge cases, and consequences.' },
  ],
  [INTERVIEW_TYPES.APTITUDE]: [
    { key: 'logicalReasoning', label: 'Logical Reasoning', description: 'Structured reasoning, patterns, and valid conclusions.' },
    { key: 'quantitativeReasoning', label: 'Quantitative Reasoning', description: 'Comfort with numbers, quantities, and mathematical relationships.' },
    { key: 'problemSolvingApproach', label: 'Problem-Solving Approach', description: 'Method, steps, and strategy used to solve the problem.' },
    { key: 'accuracy', label: 'Accuracy', description: 'Correctness of the final answer or key steps.' },
    { key: 'analyticalThinking', label: 'Analytical Thinking', description: 'Breaking information apart, comparing cases, and drawing sound inferences.' },
  ],
  [INTERVIEW_TYPES.RESUME]: [
    { key: 'projectOwnership', label: 'Project Ownership', description: 'Clear ownership, responsibility, and personal contribution.' },
    { key: 'technicalUnderstanding', label: 'Technical Understanding', description: 'Understanding of the technologies and design choices used in the work.' },
    { key: 'resumeProblemSolving', label: 'Problem-Solving', description: 'How real project challenges were analyzed and solved.' },
    { key: 'technicalDecisionMaking', label: 'Technical Decision-Making', description: 'Reasoning behind technical choices, trade-offs, and alternatives.' },
    { key: 'projectImpactContribution', label: 'Project Impact & Contribution', description: 'Impact, outcomes, and value delivered by the candidate’s work.' },
  ],
};

const STRATEGIES = Object.fromEntries(
  Object.entries(DEFINITIONS).map(([type, criteria]) => [type, { analytics: criteria.map((c) => c.key), criteria }])
);

const CORE_TYPES = [INTERVIEW_TYPES.TECHNICAL, INTERVIEW_TYPES.HR, INTERVIEW_TYPES.APTITUDE, INTERVIEW_TYPES.RESUME];
const CORE_METRICS = CORE_TYPES.flatMap((type) => STRATEGIES[type].analytics);

function getStrategy(type) {
  const strategy = STRATEGIES[type];
  if (!strategy) throw new Error(`Unsupported interview type: ${type}`);
  return strategy;
}

function getCriteria(type) {
  return getStrategy(type).criteria.map((c) => ({ ...c }));
}

function normalizeAnalytics(type, raw) {
  const strategy = getStrategy(type);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid analytics value: analytics must be an object');
  const allowed = new Set(strategy.analytics);
  const entries = Object.entries(raw);
  if (entries.length === 0) throw new Error('Invalid analytics value: at least one assessed criterion is required');

  const result = {};
  for (const [key, value] of entries) {
    if (!allowed.has(key)) throw new Error(`Invalid analytics value: unknown criterion ${key}`);
    if (value === null || value === undefined || value === '') throw new Error(`Invalid analytics value: ${key}`);
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0 || number > 100) throw new Error(`Invalid analytics value: ${key}`);
    result[key] = Math.round(number);
  }

  return result;
}

module.exports = { getStrategy, getCriteria, normalizeAnalytics, STRATEGIES, CORE_TYPES, CORE_METRICS, DEFINITIONS };
