const { INTERVIEW_TYPES } = require('../constants/interviewTypes');

const HR_COMPETENCIES = [
  { key: 'communication', label: 'Communication' },
  { key: 'teamworkCollaboration', label: 'Teamwork & Collaboration' },
  { key: 'conflictResolutionProblemSolving', label: 'Conflict Resolution & Problem-Solving' },
  { key: 'adaptability', label: 'Adaptability' },
  { key: 'ownershipInitiative', label: 'Ownership & Initiative' },
];

const HR_KEY_SET = new Set(HR_COMPETENCIES.map((c) => c.key));
const HR_LABELS = Object.fromEntries(HR_COMPETENCIES.map((c) => [c.key, c.label]));
const HR_ALIASES = {
  teamwork: 'teamworkCollaboration',
  team_work: 'teamworkCollaboration',
  collaboration: 'teamworkCollaboration',
  teamwork_collaboration: 'teamworkCollaboration',
  conflict_resolution: 'conflictResolutionProblemSolving',
  problem_solving: 'conflictResolutionProblemSolving',
  conflict: 'conflictResolutionProblemSolving',
  leadership: 'ownershipInitiative',
  leadership_initiative: 'ownershipInitiative',
  initiative: 'ownershipInitiative',
  ownership: 'ownershipInitiative',
  ownership_initiative: 'ownershipInitiative',
  time_management: 'ownershipInitiative',
  decision_making: 'conflictResolutionProblemSolving',
  feedback: 'adaptability',
  feedback_handling: 'adaptability',
  strengths_weaknesses: 'communication',
  motivation_goals: 'ownershipInitiative',
  workplace_challenges: 'adaptability',
  stress: 'adaptability',
  stress_management: 'adaptability',
  pressure: 'adaptability',
};

function normalizeKey(value) {
  const raw = String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!raw) return '';
  if (HR_KEY_SET.has(raw)) return raw;
  if (HR_ALIASES[raw]) return HR_ALIASES[raw];
  const compact = raw.replace(/_/g, '');
  for (const c of HR_COMPETENCIES) {
    const keyCompact = c.key.toLowerCase();
    if (compact === keyCompact || compact.includes(keyCompact) || keyCompact.includes(compact)) return c.key;
  }
  return raw;
}

function defaultState(interviewType) {
  if (interviewType === INTERVIEW_TYPES.HR) {
    return { version: 1, type: INTERVIEW_TYPES.HR, coveredCompetencies: [], currentCompetency: null, followUpUsed: false, askedQuestionHistory: [] };
  }
  return { version: 1, type: interviewType || 'UNKNOWN', coveredAreas: [], currentArea: null, followUpUsed: false, askedQuestions: [] };
}

function normalizeHrState(raw) {
  const base = defaultState(INTERVIEW_TYPES.HR);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const covered = Array.isArray(raw.coveredCompetencies)
    ? [...new Set(raw.coveredCompetencies.map(normalizeKey).filter((k) => HR_KEY_SET.has(k)))]
    : [];
  let current = normalizeKey(raw.currentCompetency);
  if (!HR_KEY_SET.has(current) || covered.includes(current)) current = null;
  const followUpUsed = current ? raw.followUpUsed === true : false;
  const askedQuestionHistory = Array.isArray(raw.askedQuestionHistory)
    ? raw.askedQuestionHistory.filter((q) => typeof q === 'string' && q.trim()).map((q) => q.trim()).slice(-20)
    : [];
  return { ...base, coveredCompetencies: covered, currentCompetency: current, followUpUsed, askedQuestionHistory };
}

function normalizeState(interviewType, raw) {
  if (interviewType === INTERVIEW_TYPES.HR) return normalizeHrState(raw);
  const base = defaultState(interviewType);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const coveredAreas = Array.isArray(raw.coveredAreas) ? raw.coveredAreas.filter((v) => typeof v === 'string' && v.trim()).slice(-20) : [];
  const askedQuestions = Array.isArray(raw.askedQuestions) ? raw.askedQuestions.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()).slice(-20) : [];
  const currentArea = typeof raw.currentArea === 'string' && raw.currentArea.trim() ? raw.currentArea.trim().slice(0, 80) : null;
  return { ...base, coveredAreas, currentArea, followUpUsed: raw.followUpUsed === true, askedQuestions };
}

function getRemainingHrCompetencies(state) {
  const covered = new Set((state && state.coveredCompetencies) || []);
  if (state && state.currentCompetency) covered.add(state.currentCompetency);
  return HR_COMPETENCIES.filter((c) => !covered.has(c.key));
}

function buildHrPlan(state, questionNumber, questionLimit) {
  const remainingTurns = Math.max(0, questionLimit - questionNumber);
  const remaining = getRemainingHrCompetencies(state);
  const current = state && state.currentCompetency ? state.currentCompetency : null;
  const followUpUsed = state && state.followUpUsed === true;
  const canFollowUp = Boolean(current) && !followUpUsed && remainingTurns > 0;
  return {
    currentCompetency: current ? { key: current, label: HR_LABELS[current] || current } : null,
    followUpUsed,
    canFollowUp,
    coveredCompetencies: ((state && state.coveredCompetencies) || []).map((k) => HR_LABELS[k] || k),
    remainingCompetencies: remaining.map((c) => ({ key: c.key, label: c.label })),
    remainingTurns,
    askedQuestionHistory: ((state && state.askedQuestionHistory) || []).slice(-8),
  };
}

function pickSuggestedCompetency(state) {
  const remaining = getRemainingHrCompetencies(state);
  if (remaining.length === 0) return null;
  const idx = ((state && state.coveredCompetencies && state.coveredCompetencies.length) || 0) % remaining.length;
  return remaining[idx];
}

function transitionHrState(state, opts) {
  const options = opts || {};
  const next = normalizeHrState(state);
  const asked = typeof options.currentQuestion === 'string' && options.currentQuestion.trim() ? options.currentQuestion.trim() : null;
  if (asked) next.askedQuestionHistory = [...next.askedQuestionHistory.filter((q) => q !== asked), asked].slice(-20);

  const meta = options.aiMeta && typeof options.aiMeta === 'object' ? options.aiMeta : {};
  const action = String(meta.action || '').toLowerCase();
  const suggested = normalizeKey(meta.competency);

  if (!next.currentCompetency) {
    const inferred = HR_KEY_SET.has(suggested) && !next.coveredCompetencies.includes(suggested)
      ? suggested
      : ((pickSuggestedCompetency(next) || {}).key || null);
    if (inferred) next.currentCompetency = inferred;
  }

  const canFollowUp = Boolean(next.currentCompetency) && next.followUpUsed === false;
  const wantsFollowUp = action === 'follow_up' || meta.followUp === true;
  if (options.hasNextQuestion && canFollowUp && wantsFollowUp) {
    next.followUpUsed = true;
  } else {
    if (next.currentCompetency) next.coveredCompetencies = [...new Set([...next.coveredCompetencies, next.currentCompetency])];
    next.currentCompetency = null;
    next.followUpUsed = false;
    if (options.hasNextQuestion) {
      let chosen = HR_KEY_SET.has(suggested) && !next.coveredCompetencies.includes(suggested) ? suggested : null;
      if (!chosen) chosen = ((pickSuggestedCompetency(next) || {}).key || null);
      next.currentCompetency = chosen;
      next.followUpUsed = false;
    }
  }

  const nextAsked = typeof options.nextQuestionContent === 'string' && options.nextQuestionContent.trim() ? options.nextQuestionContent.trim() : null;
  if (nextAsked) next.askedQuestionHistory = [...next.askedQuestionHistory.filter((q) => q !== nextAsked), nextAsked].slice(-20);
  return next;
}

function initialStateForSession(interviewType, options) {
  const opts = options || {};
  const state = defaultState(interviewType);
  if (interviewType === INTERVIEW_TYPES.HR) {
    if (opts.firstQuestion && opts.firstQuestion.content) state.askedQuestionHistory = [String(opts.firstQuestion.content)];
  } else if (opts.firstQuestion && opts.firstQuestion.content) {
    state.askedQuestions = [String(opts.firstQuestion.content)];
  }
  return state;
}

module.exports = {
  HR_COMPETENCIES,
  defaultState,
  normalizeState,
  buildHrPlan,
  transitionHrState,
  initialStateForSession,
  normalizeKey,
};
