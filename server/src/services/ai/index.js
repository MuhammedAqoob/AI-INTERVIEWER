const cohereProvider = require('./cohere');
const groqProvider = require('./groq');
const zaiProvider = require('./zai');
const promptBuilder = require('../promptBuilder');
const { normalizeAnalytics } = require('../interviewStrategy');
const AppError = require('../../utils/AppError');

const PROVIDERS = { cohere: cohereProvider, groq: groqProvider, zai: zaiProvider };
const DEFAULT_PRIORITY = ['cohere', 'groq', 'zai'];
let priority = [...DEFAULT_PRIORITY];
const providerState = new Map();

const numberSetting = (name, fallback) => {
  const value = Number.parseInt(process.env[name], 10);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
};
const log = (...args) => { if (process.env.NODE_ENV !== 'production') console.log('[AI]', ...args); };
const operationTimeout = () => numberSetting('AI_OPERATION_TIMEOUT_MS', 30000);
const requestTimeout = () => numberSetting('AI_REQUEST_TIMEOUT', 12000);
const circuitCooldown = () => numberSetting('AI_CIRCUIT_COOLDOWN_MS', 20000);
const providerLimit = (name) => numberSetting(`AI_${name.toUpperCase()}_CONCURRENCY`, 4);
const retryCount = () => Math.min(numberSetting('AI_RETRY_COUNT', 1), 2);

function classifyError(error) {
  if (error?.code === 'AI_PROVIDER_SATURATED') return { kind: 'saturated', retryable: false, penalize: false };
  if (error?.code === 'AI_OPERATION_TIMEOUT') return { kind: 'timeout', retryable: false, penalize: true };
  if (error?.code === 'AI_PROVIDER_TIMEOUT') return { kind: 'timeout', retryable: false, penalize: true };
  const status = Number(error?.status || error?.statusCode || error?.response?.status);
  if (status === 429) return { kind: 'rate_limited', retryable: false, penalize: true, cooldownMs: Math.max(circuitCooldown(), 30000) };
  if (status === 401 || status === 403) return { kind: 'auth', retryable: false, penalize: true, cooldownMs: Math.max(circuitCooldown(), 60000) };
  if (status === 400) return { kind: 'bad_request', retryable: false, penalize: true };
  if (status === 408) return { kind: 'timeout', retryable: true, penalize: true };
  if (status >= 500 && status <= 599) return { kind: 'server', retryable: true, penalize: true };
  if (error?.name === 'AbortError') return { kind: 'timeout', retryable: false, penalize: true };
  if (error instanceof SyntaxError) return { kind: 'bad_output', retryable: true, penalize: true };
  const message = String(error?.message || '').toLowerCase();
  if (message.includes('timeout') || message.includes('timed out')) return { kind: 'timeout', retryable: true, penalize: true };
  if (message.includes('fetch failed') || message.includes('network') || message.includes('econnreset') || message.includes('etimedout') || message.includes('enotfound') || message.includes('socket') || message.includes('connection')) {
    return { kind: 'transient', retryable: true, penalize: true };
  }
  // Unknown provider failures are treated as unhealthy but not retried by default.
  return { kind: 'unknown', retryable: false, penalize: true };
}

function stateFor(name) {
  if (!providerState.has(name)) providerState.set(name, { active: 0, failures: 0, openUntil: 0 });
  return providerState.get(name);
}
function remaining(deadline) { return Math.max(0, deadline - Date.now()); }
function operationExpired(deadline) { return remaining(deadline) <= 0; }
function timeoutError() { const error = new Error('AI operation deadline exceeded'); error.code = 'AI_OPERATION_TIMEOUT'; return error; }
function saturatedError(name) { const error = new Error(`${name} concurrency limit reached`); error.code = 'AI_PROVIDER_SATURATED'; return error; }

function moveToFront(name) {
  priority = [name, ...priority.filter((provider) => provider !== name)];
}
function moveToBack(name) {
  priority = [...priority.filter((provider) => provider !== name), name];
}
function canUseProvider(name) {
  const state = stateFor(name);
  if (state.openUntil > Date.now()) return false;
  if (state.openUntil) {
    state.openUntil = 0;
    state.failures = 0;
    log(`${name} recovered and is eligible again`);
  }
  return true;
}
function recordSuccess(name) {
  const state = stateFor(name);
  state.failures = 0;
  state.openUntil = 0;
  moveToFront(name);
  log(`${name} is current primary`);
}
function recordFailure(name, error, decision = classifyError(error)) {
  if (decision.penalize === false) return;
  const state = stateFor(name);
  state.failures += 1;
  const cooldownMs = decision.cooldownMs ?? circuitCooldown();
  state.openUntil = Date.now() + cooldownMs;
  moveToBack(name);
  log(`${name} failed (${decision.kind}) and was locked for ${cooldownMs}ms; priority is now ${priority.join(' -> ')}`, error?.message || 'unknown error');
}
function liveAiUnavailable(error) {
  const reason = error?.message ? ` Diagnostic: ${error.message}` : '';
  log('operation failed:', error?.message || 'deadline reached');
  const message = process.env.NODE_ENV === 'development'
    ? `Live AI is unavailable. Check your internet connection and AI provider configuration, then try again.${reason}`
    : 'Live AI is unavailable. Please try again later.';
  return new AppError(message, 503);
}

function releaseSlot(name) { stateFor(name).active = Math.max(0, stateFor(name).active - 1); }
function acquireSlot(name) {
  const state = stateFor(name);
  if (state.active >= providerLimit(name)) throw saturatedError(name);
  state.active += 1;
}
async function sleep(ms) { await new Promise((resolve) => setTimeout(resolve, ms)); }

async function invokeProvider(name, method, params, deadline) {
  const provider = PROVIDERS[name];
  if (!provider) throw new AppError(`Unknown AI provider: ${name}`, 500);
  const effectiveTimeout = Math.min(requestTimeout(), remaining(deadline));
  if (effectiveTimeout <= 0) throw timeoutError();
  acquireSlot(name);
  // Abort the underlying provider request when the local budget ends, so we
  // don't keep work running after moving to the next provider.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
  const abortPromise = new Promise((_, reject) => {
    controller.signal.addEventListener('abort', () => {
      const abortError = new Error('AI provider attempt timed out');
      abortError.status = 408;
      abortError.code = 'AI_PROVIDER_TIMEOUT';
      reject(abortError);
    }, { once: true });
  });
  try {
    log(`provider selected: ${name} (${effectiveTimeout}ms budget)`);
    const callPromise = Promise.resolve(provider[method]({ ...params, _timeoutMs: effectiveTimeout, _signal: controller.signal }));
    // Prevent late unhandled rejections if we already moved on after timeout.
    callPromise.catch(() => undefined);
    return await Promise.race([callPromise, abortPromise]);
  } finally {
    clearTimeout(timer);
    releaseSlot(name);
  }
}

function validateTurn(type, data, isFinal) {
  if (!data || typeof data.betterAnswer !== 'string' || !data.updatedSummary || typeof data.updatedSummary !== 'string') throw new Error('Missing AI turn fields');
  if (data.updatedSummary.split(/\s+/).length > 180) data.updatedSummary = data.updatedSummary.split(/\s+/).slice(0, 150).join(' ');
  data.analytics = normalizeAnalytics(type, data.analytics);
  if (typeof data.nextQuestion === 'string') data.nextQuestion = { content: data.nextQuestion, difficulty: data.nextDifficulty || data.difficulty || 'MEDIUM' };
  else if (data.nextQuestion && !data.nextQuestion.content && typeof data.nextQuestion.question === 'string') data.nextQuestion.content = data.nextQuestion.question;
  if (data.nextQuestion?.difficulty) data.nextQuestion.difficulty = String(data.nextQuestion.difficulty).toUpperCase();
  if (isFinal) data.nextQuestion = null;
  if (!isFinal && (!data.nextQuestion || typeof data.nextQuestion.content !== 'string' || !['EASY', 'MEDIUM', 'HARD'].includes(data.nextQuestion.difficulty))) throw new Error('Invalid next question');
  return data;
}

// One provider is tried at a time. Transient failures may get one quick retry
// (when deadline allows). Non-retryable failures (or exhausted retries) lock/
// demote the provider and the next healthy provider is selected.
async function execute(method, params, validate) {
  const deadline = Date.now() + operationTimeout();
  const attempted = new Set();
  let lastError;
  while (!operationExpired(deadline)) {
    const providerName = priority.find((name) => !attempted.has(name) && canUseProvider(name));
    if (!providerName) break;
    attempted.add(providerName);
    const maxAttempts = 1 + retryCount();
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const result = await invokeProvider(providerName, method, params, deadline);
        const validated = validate ? validate(result) : result;
        recordSuccess(providerName);
        return validated;
      } catch (error) {
        lastError = error;
        const decision = classifyError(error);
        // Saturation is local scheduling pressure, not a provider health failure.
        if (decision.kind === 'saturated') {
          log(`${providerName} is saturated; trying another provider`);
          break;
        }
        const canRetry = decision.retryable && attempt < maxAttempts && remaining(deadline) > 500;
        if (canRetry) {
          log(`${providerName} transient ${decision.kind} failure; retrying once (${attempt}/${maxAttempts - 1})`);
          await sleep(250);
          continue;
        }
        recordFailure(providerName, error, decision);
        break;
      }
    }
  }
  throw liveAiUnavailable(lastError || timeoutError());
}

async function generateInterviewTurn(params) {
  return execute('generateInterviewTurn', params, (result) => validateTurn(params.interviewType, result, params.questionNumber >= params.questionLimit));
}
async function generateFirstQuestion(params) { return execute('generateFirstQuestion', params); }
function resetProviderStateForTests() { priority = [...DEFAULT_PRIORITY]; providerState.clear(); }
function getProviderPriorityForTests() { return [...priority]; }

module.exports = {
  generateInterviewTurn,
  generateFirstQuestion,
  generateStructuredResponse: (prompts) => execute('generateStructuredResponse', prompts),
  buildResumeSummaryPrompt: promptBuilder.buildResumeSummaryPrompt,
  __resetProviderStateForTests: resetProviderStateForTests,
  __getProviderPriorityForTests: getProviderPriorityForTests,
};
