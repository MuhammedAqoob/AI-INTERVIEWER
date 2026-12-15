'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { interview } from '../../../lib/api';
import { Spinner, DifficultyBadge, Button, Textarea, Modal, Card } from '../../../components/ui';
import { useAuth } from '../../../components/AuthProvider';
import { useSpeechSettings } from '../../../components/SpeechSettingsProvider';
import { useSpeechSynthesis } from '../../../components/useSpeechSynthesis';
import { useSpeechRecognition } from '../../../components/useSpeechRecognition';
import VoiceSettingsMenu from '../../../components/VoiceControls';

// Time limit: 2 minutes per question
const MINUTES_PER_QUESTION = 2;

// Playful "thinking" phrases shown while an answer is being evaluated, so the
// wait feels like a chat companion mulling it over rather than a blank spinner.
const EVAL_PHRASES = [
  'combobulating',
  'building sentience',
  'consulting the vibes',
  'counting neurons',
  'reticulating splines',
  'warming up the brain',
  'overthinking this beautifully',
  'cross-referencing the multiverse',
  'asking the rubber duck',
  'untangling your thoughts',
  'doing mental push-ups',
  'sharpening the pencil',
  'brewing a fresh opinion',
  'simulating a thousand interviews',
  'gathering good energy',
  'polishing the feedback',
];

function pickEvalPhrase(exclude) {
  const pool = exclude ? EVAL_PHRASES.filter((p) => p !== exclude) : EVAL_PHRASES;
  return pool[Math.floor(Math.random() * pool.length)];
}

function getTimeLimitMs(questionLimit) {
  return questionLimit * MINUTES_PER_QUESTION * 60 * 1000;
}

// ?? Pause-aware countdown bookkeeping ????????????????????????????????
// Server-side pausedAt/accumulatedPauseMs are the source of truth.
// localStorage is only a legacy fallback for sessions created before the
// pause-tracking migration (pauseDurationUnknown=true). Never add local offset
// on top of authoritative server pause fields.
const pauseKey = (sessionId) => `interview-pause:${sessionId}`;

function readPauseState(sessionId) {
  if (typeof window === 'undefined') return { pausedMs: 0, pausedAt: null };
  try {
    const raw = window.localStorage.getItem(pauseKey(sessionId));
    if (!raw) return { pausedMs: 0, pausedAt: null };
    const parsed = JSON.parse(raw);
    return {
      pausedMs: Number(parsed?.pausedMs) || 0,
      pausedAt: typeof parsed?.pausedAt === 'number' ? parsed.pausedAt : null,
    };
  } catch {
    return { pausedMs: 0, pausedAt: null };
  }
}

function writePauseState(sessionId, state) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(pauseKey(sessionId), JSON.stringify(state));
  } catch {
    // Storage unavailable ? timer simply runs without freeze.
  }
}

// Fold any in-progress local pause into accumulated total and return it.
// Used only for legacy sessions where server pause duration is unknown.
function settlePause(sessionId) {
  const state = readPauseState(sessionId);
  if (state.pausedAt) {
    state.pausedMs += Math.max(0, Date.now() - state.pausedAt);
    state.pausedAt = null;
    writePauseState(sessionId, state);
  }
  return state.pausedMs;
}

function markPaused(sessionId) {
  const state = readPauseState(sessionId);
  if (!state.pausedAt) {
    state.pausedAt = Date.now();
    writePauseState(sessionId, state);
  }
}

function clearPauseState(sessionId) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(pauseKey(sessionId));
  } catch {
    // ignore
  }
}

function serverPauseOffsetMs(session) {
  const accumulated = Number(session?.accumulatedPauseMs) || 0;
  const pausedAt = session?.pausedAt ? new Date(session.pausedAt).getTime() : null;
  const activePause = pausedAt && Number.isFinite(pausedAt) ? Math.max(0, Date.now() - pausedAt) : 0;
  return accumulated + activePause;
}

function hasServerPauseTracking(session) {
  return session && session.accumulatedPauseMs !== undefined && session.accumulatedPauseMs !== null;
}

function formatTime(seconds) {
  if (seconds <= 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function Timer({ startedAt, questionLimit, onTimeUp, isActive, pauseOffsetMs = 0 }) {
  const [remaining, setRemaining] = useState(null);
  const endedRef = useRef(false);

  useEffect(() => {
    if (!startedAt || !isActive) return;

    const start = new Date(startedAt).getTime();
    const limit = getTimeLimitMs(questionLimit);

    const tick = () => {
      const elapsed = Date.now() - start - pauseOffsetMs;
      const left = Math.max(0, Math.ceil((limit - elapsed) / 1000));
      setRemaining(left);
      if (left <= 0 && !endedRef.current) {
        endedRef.current = true;
        onTimeUp();
      }
    };

    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [startedAt, questionLimit, onTimeUp, isActive, pauseOffsetMs]);

  if (remaining === null || !isActive) return null;

  const totalSeconds = getTimeLimitMs(questionLimit) / 1000;
  const pct = remaining / totalSeconds;
  const isLow = pct < 0.2;
  const isCritical = pct < 0.1;

  return (
    <span className={`inline-flex items-center gap-2 text-base font-mono font-bold px-4 py-2 rounded-full border shadow-sm ${
      isCritical
        ? 'text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-700 animate-pulse'
        : isLow
          ? 'text-amber-600 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700'
          : 'text-brand-600 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/50 border-brand-200 dark:border-brand-800'
    }`}>
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
      {formatTime(remaining)}
    </span>
  );
}

function BetterAnswer({ betterAnswer }) {
  const [open, setOpen] = useState(false);
  if (!betterAnswer) return null;
  return (
    <div className="mt-1.5 text-left">
      <button
        onClick={() => setOpen(!open)}
        className="text-[11px] font-medium text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 transition-colors cursor-pointer select-none"
      >
        {open ? '▾ Hide better answer' : '▸ Better answer'}
      </button>
      {open && (
        <div className="mt-1.5 p-3 bg-brand-50 dark:bg-brand-950/40 border border-brand-200/60 dark:border-brand-800/60 rounded-xl text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
          {betterAnswer}
        </div>
      )}
    </div>
  );
}

// Human-friendly message for SpeechRecognition error codes.
function speechErrorMessage(code) {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was blocked. Allow it in your browser settings and try again.';
    case 'no-speech':
      return 'No speech detected. Tap the mic and try again.';
    case 'audio-capture':
      return 'No microphone was found on this device.';
    case 'network':
      return 'Voice input needs a network connection.';
    case 'unsupported':
    case 'start-failed':
      return 'Voice input is not supported in this browser.';
    default:
      return 'Voice input stopped. Please try again.';
  }
}

// Small circular AI avatar used in the transcript.
function AiAvatar() {
  return (
    <div className="w-7 h-7 rounded-full bg-brand-50 dark:bg-brand-950 text-brand-600 dark:text-brand-400 flex items-center justify-center flex-shrink-0">
      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2l1.6 4.9L18.5 8.5 13.6 10 12 14.9 10.4 10 5.5 8.5l4.9-1.6L12 2zM5 15l.8 2.4 2.4.8-2.4.8L5 21.4 4.2 19 1.8 18.2 4.2 17.4 5 15zm14 0l.8 2.4 2.4.8-2.4.8L19 21.4l-.8-2.4-2.4-.8 2.4-.8L19 15z" />
      </svg>
    </div>
  );
}

// Siri-like circular fluid voice visualizer with optional status overlay.
function VoiceVisualizer({ active, label = 'AI', caption }) {
  return (
    <div className="relative flex items-center justify-center w-28 h-28 sm:w-72 sm:h-72 lg:w-80 lg:h-80">
      <div className={`siri-orb ${active ? 'siri-orb--active' : ''}`} aria-hidden="true">
        <span className="siri-layer siri-layer--glow" />
        <span className="siri-layer siri-layer--a" />
        <span className="siri-layer siri-layer--b" />
        <span className="siri-layer siri-layer--c" />
        <span className="siri-core">{label}</span>
      </div>
      {caption && (
        <div className="absolute bottom-[110%] left-1/2 -translate-x-1/2 mb-2 px-3 py-1.5 text-xs sm:text-sm font-medium text-white bg-black/60 dark:bg-white/70 rounded-full whitespace-nowrap shadow-lg z-20 border border-white/10 dark:border-white/20">
          {caption}
        </div>
      )}
    </div>
  );
}

// Circular call-control button used along the bottom of the stage.
function StageButton({ label, onClick, active = false, danger = false, brand = false, disabled = false, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`inline-flex items-center justify-center w-12 h-12 rounded-full border shadow-sm transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-40 disabled:pointer-events-none ${
        danger
          ? 'bg-rose-500 hover:bg-rose-600 text-white border-rose-500'
          : active || brand
            ? 'bg-brand-600 hover:bg-brand-700 text-white border-brand-600'
            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:text-brand-600 dark:hover:text-brand-400'
      }`}
    >
      {children}
    </button>
  );
}

function StatusPill({ status }) {
  const config = {
    ACTIVE: { label: 'Live', dot: 'bg-emerald-500 animate-pulse' },
    PAUSED: { label: 'Paused', dot: 'bg-amber-500' },
    COMPLETED: { label: 'Completed', dot: 'bg-slate-400' },
  }[status] || { label: 'Live', dot: 'bg-emerald-500 animate-pulse' };

  return (
    <span className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm text-sm font-bold text-slate-700 dark:text-slate-200">
      <span className={`w-2.5 h-2.5 rounded-full ${config.dot}`} />
      {config.label}
    </span>
  );
}

export default function InterviewRoomPage() {
  const router = useRouter();
  const { sessionId } = useParams();
  const { markGuest } = useAuth();
  const [data, setData] = useState(null);
  const [answer, setAnswer] = useState('');
  const [sending, setSending] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState('');
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [legacyPauseOffset, setLegacyPauseOffset] = useState(0);
  const [resuming, setResuming] = useState(false);
  const [legacyPauseUnrecoverable, setLegacyPauseUnrecoverable] = useState(false);
  const [evalPhrase, setEvalPhrase] = useState('');
  const [isMobile, setIsMobile] = useState(false);

  const [finalFeedback, setFinalFeedback] = useState(null);
  const [pendingAnswer, setPendingAnswer] = useState('');

  const { autoSpeak } = useSpeechSettings();
  const speech = useSpeechSynthesis();
  const spokenRef = useRef(null);
  const prevAutoSpeakRef = useRef(autoSpeak);
  const speechBaseRef = useRef('');
  const feedRef = useRef(null);

  const handleTranscript = useCallback((spoken) => {
    const base = speechBaseRef.current;
    const combined = [base, spoken].filter(Boolean).join(' ').trim();
    setAnswer(combined.slice(0, 5000));
  }, []);
  const recognition = useSpeechRecognition({ onFinal: handleTranscript });

  const isCompleted = data?.status === 'COMPLETED' || !!finalFeedback;
  const isPaused = data?.status === 'PAUSED';
  const isActive = data?.status === 'ACTIVE';
  // Legacy PAUSED sessions created before pause-tracking migration have no recoverable server pause duration.
  // Use localStorage fallback only for that unknown-legacy case; otherwise server fields are authoritative.
  const legacyPauseUnknown = !!(data?.pauseDurationUnknown);
  const serverHasPauseData = (Number(data?.accumulatedPauseMs) || 0) > 0 || !!data?.pausedAt;
  // For pre-migration active sessions that were previously paused/resumed locally, localStorage may hold
  // the only pause record. Use it as best-effort fallback when server has no pause data.
  const useLegacyLocal = legacyPauseUnknown || (!serverHasPauseData && legacyPauseOffset > 0);
  const pauseOffset = useLegacyLocal ? legacyPauseOffset : (hasServerPauseTracking(data) ? serverPauseOffsetMs(data) : 0);
  const timerAuthorityUnknown = legacyPauseUnrecoverable || (legacyPauseUnknown && legacyPauseOffset <= 0 && typeof window !== 'undefined' && !readPauseState(sessionId).pausedAt);

  const load = async () => {
    setError('');
    setResuming(true);
    try {
      const details = await interview.details(sessionId);
      const legacyUnknown = !!details.data?.pauseDurationUnknown;
      const serverHasPauseData = (Number(details.data?.accumulatedPauseMs) || 0) > 0 || !!details.data?.pausedAt;
      // Best-effort local fallback: only for legacy unknown sessions, or pre-migration active sessions
      // that have no server pause data but do have a local pause record.
      const local = readPauseState(sessionId);
      const localOffset = (legacyUnknown || !serverHasPauseData) ? settlePause(sessionId) : (local.pausedAt ? settlePause(sessionId) : 0);
      if (localOffset > 0 || legacyUnknown) setLegacyPauseOffset(localOffset);

      let next = details.data;
      // Explicit legacy-PAUSED case: server cannot know how long it was paused before migration.
      // We do not guess zero. Use localStorage only if present; otherwise block auto-expiry and show notice.
      if (legacyUnknown && next.status === 'PAUSED' && localOffset <= 0 && !local.pausedAt) {
        setData(next);
        setLegacyPauseUnrecoverable(true);
        setError('This session was paused before pause tracking was enabled, and this device has no saved pause duration. Resume/end it manually; timer auto-expiry is disabled to avoid a false timeout.');
        return;
      }
      if (next.status === 'PAUSED') {
        // Resume on server before exposing timer as active; prevents stale 0/time-up from missing pause data.
        const resumed = await interview.resume(sessionId);
        next = resumed.data;
        const resumedHasServerPauseData = (Number(next.accumulatedPauseMs) || 0) > 0 || !!next.pausedAt;
        if (resumedHasServerPauseData) {
          clearPauseState(sessionId);
          setLegacyPauseOffset(0);
        } else {
          // Legacy unknown pause duration: keep localStorage fallback only.
          // Do not claim recovery; server accumulatedPauseMs remains 0/unknown-history.
        }
      } else if (next.status === 'COMPLETED') {
        clearPauseState(sessionId);
      } else {
        const activeHasServerPauseData = (Number(next.accumulatedPauseMs) || 0) > 0 || !!next.pausedAt;
        if (activeHasServerPauseData) {
          clearPauseState(sessionId);
          setLegacyPauseOffset(0);
        }
      }
      setData(next);
    } catch (err) {
      if (err?.status === 401) {
        markGuest();
        router.push('/login');
      } else if (err?.status === 403 || err?.status === 404) {
        router.push('/history');
      } else {
        setError(err?.message || "Couldn't load this interview. Please try again.");
      }
    } finally {
      setResuming(false);
    }
  };

  useEffect(() => {
    load();
  }, [sessionId]);

  // Mobile detection for Enter-key behavior (desktop sends on Enter, mobile = new line)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    setIsMobile(mq.matches);
    const handler = () => setIsMobile(mq.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  // Lock body scroll on this page so only the chat feed scrolls internally
  // (prevents white space showing below the answer composer on mobile)
  useEffect(() => {
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
      document.documentElement.style.overflow = '';
    };
  }, []);

  // Keep the newest message (and the "thinking" bubble) in view as the chat grows.
  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [data?.answers?.length, sending, data?.currentQuestionNumber]);

  const handleTimeUp = useCallback(async () => {
    speech.stop();
    try {
      const res = await interview.end(sessionId);
      clearPauseState(sessionId);
      router.push(`/history/${res.data.sessionId || sessionId}`);
    } catch {
      setError('Time is up! Session has been completed.');
      await load();
    }
  }, [sessionId, router, load, speech.stop]);

  const handlePauseAndLeave = async () => {
    setActionLoading(true);
    speech.stop();
    recognition.stop();
    try {
      if (data?.status === 'ACTIVE') {
        const res = await interview.pause(sessionId);
        setData((prev) => ({ ...(prev || {}), ...(res.data || {}), status: res.data?.status || 'PAUSED' }));
        clearPauseState(sessionId);
      }
      router.push('/dashboard');
    } catch (err) {
      setError(err.message || 'Failed to pause session.');
      // Do not navigate on pause failure; keep session state authoritative.
    } finally {
      setActionLoading(false);
      setShowLeaveModal(false);
    }
  };

  const handleLeaveToDashboard = async () => {
    if (isCompleted) { router.push('/dashboard'); return; }
    if (data?.status === 'ACTIVE') {
      setActionLoading(true);
      speech.stop();
      recognition.stop();
      try {
        const res = await interview.pause(sessionId);
        setData((prev) => ({ ...(prev || {}), ...(res.data || {}), status: res.data?.status || 'PAUSED' }));
        clearPauseState(sessionId);
        router.push('/dashboard');
      } catch (err) {
        setError(err.message || 'Failed to pause session before leaving.');
      } finally {
        setActionLoading(false);
      }
      return;
    }
    router.push('/dashboard');
  };

  const handleCompleteAndLeave = async () => {
    setActionLoading(true);
    speech.stop();
    recognition.stop();
    try {
      const res = await interview.end(sessionId);
      clearPauseState(sessionId);
      router.push(`/history/${res.data.sessionId || sessionId}`);
    } catch (err) {
      setError(err.message || 'Failed to complete session.');
    } finally {
      setActionLoading(false);
      setShowLeaveModal(false);
    }
  };

  const handleDeleteAndLeave = async () => {
    setActionLoading(true);
    speech.stop();
    recognition.stop();
    try {
      await interview.delete(sessionId);
      clearPauseState(sessionId);
      router.push('/dashboard');
    } catch (err) {
      setError(err.message || 'Failed to delete session.');
    } finally {
      setActionLoading(false);
      setShowLeaveModal(false);
    }
  };

  const handleRetake = async () => {
    setActionLoading(true);
    speech.stop();
    recognition.stop();
    try {
      const res = await interview.retake(sessionId);
      router.push(`/interview/${res.data.sessionId}`);
    } catch (err) {
      setError(err.message || 'Failed to start retake.');
    } finally {
      setActionLoading(false);
      setShowLeaveModal(false);
    }
  };

  const isNonResumeActive = isActive && data?.interviewType !== 'RESUME';

  const submit = async () => {
    if (!answer.trim() || sending) return;
    const submitted = answer;
    setSending(true);
    setEvalPhrase(pickEvalPhrase());
    setPendingAnswer(submitted);
    setAnswer('');
    speech.stop();
    recognition.stop();
    try {
      const res = await interview.answer(sessionId, submitted);
      if (res.data.interviewEnded) {
        clearPauseState(sessionId);
        setFinalFeedback(res.data.closingMessage || res.data.betterAnswer || 'Thank you for completing the interview.');
      } else {
        await load();
      }
    } catch (err) {
      setError(err.message);
      setAnswer(submitted);
    } finally {
      setSending(false);
      setPendingAnswer('');
    }
  };

  // Cycle the playful "thinking" phrase every couple of seconds while evaluating.
  useEffect(() => {
    if (!sending) return;
    const id = setInterval(() => setEvalPhrase((prev) => pickEvalPhrase(prev)), 2000);
    return () => clearInterval(id);
  }, [sending]);

  // Re-arm auto-speak when it is switched back on (not on initial mount) so the
  // current question reads out, without a spurious double-speak under StrictMode.
  useEffect(() => {
    if (autoSpeak && !prevAutoSpeakRef.current) spokenRef.current = null;
    prevAutoSpeakRef.current = autoSpeak;
  }, [autoSpeak]);

  // Speak each newly generated question exactly once. The ref key (question
  // number + text) makes this idempotent across re-renders and StrictMode's
  // double-invoked effects, and speak() cancels any prior utterance first.
  useEffect(() => {
    if (!autoSpeak || !isActive) return;
    // On iOS speech can't start before the first tap; wait for the unlock.
    if (!speech.unlocked) return;
    // Wait for the async voice list so the female voice is applied on first play.
    if (speech.supported && speech.voices.length === 0) return;
    const content = data?.currentQuestion?.content;
    if (!content) return;
    const key = `${data.currentQuestionNumber}|${content}`;
    if (spokenRef.current === key) return;
    spokenRef.current = key;
    speech.speak(content);
  }, [
    autoSpeak,
    isActive,
    speech.unlocked,
    speech.supported,
    speech.voices.length,
    data?.currentQuestion?.content,
    data?.currentQuestionNumber,
    speech.speak,
  ]);

  // Speak the final closing message once when the interview completes.
  useEffect(() => {
    if (!autoSpeak || !isCompleted || !finalFeedback) return;
    if (!speech.unlocked) return;
    if (speech.supported && speech.voices.length === 0) return;
    const key = `closing|${finalFeedback}`;
    if (spokenRef.current === key) return;
    spokenRef.current = key;
    speech.speak(finalFeedback);
  }, [
    autoSpeak,
    isCompleted,
    finalFeedback,
    speech.unlocked,
    speech.supported,
    speech.voices.length,
    speech.speak,
  ]);

  const toggleMic = () => {
    if (recognition.listening) {
      recognition.stop();
      return;
    }
    // Never record while the interviewer is speaking (avoids capturing the TTS).
    speech.stop();
    speechBaseRef.current = answer;
    recognition.start();
  };

  if (!data && error) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4">
        <Card className="p-8 text-center max-w-md w-full">
          <p className="text-lg font-bold text-slate-900 dark:text-slate-100">Couldn't load this interview</p>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 mb-6">
            Please check your connection and try again, or head back to your dashboard.
          </p>
          <div className="flex flex-col sm:flex-row gap-2 justify-center">
            <Button variant="primary" onClick={load}>Try Again</Button>
            <Button variant="ghost" onClick={handleLeaveToDashboard} loading={actionLoading}>Back to Dashboard</Button>
          </div>
        </Card>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
        <div className="flex items-center gap-3 text-sm font-medium text-slate-500 dark:text-slate-400">
          <Spinner className="w-6 h-6 text-brand-600 dark:text-brand-400" />
          <span>{isCompleted ? 'Loading interview transcript...' : 'Connecting to AI Interview Room...'}</span>
        </div>
      </div>
    );
  }

  const answers = data.answers || [];
  const answeredCount = answers.length;
  const totalQuestions = data.questionLimit || 1;
  const progressPct = isCompleted
    ? 100
    : Math.min(100, Math.round((answeredCount / totalQuestions) * 100));
  const questionNumber = data.currentQuestionNumber || answeredCount + 1;

  const questionText = data.currentQuestion?.content || '';
  const aiSpeaking = speech.speaking && !speech.paused;
  const isVoiceActive = aiSpeaking || recognition.listening;

  let statusCaption = 'Tap the mic to answer by voice';
  if (isCompleted) statusCaption = 'Session ended';
  else if (recognition.listening) statusCaption = 'You are speaking…';
  else if (aiSpeaking) statusCaption = 'AI interviewer is speaking…';
  else if (speech.paused) statusCaption = 'Playback paused';

  const primaryLabel = aiSpeaking ? 'Pause question' : speech.paused ? 'Resume question' : 'Play question';

  // Voice can't play in in-app/embedded browsers or where the Web Speech API is
  // missing — surface a gentle nudge to open the page in a full browser.
  const voiceLimited = !speech.supported || speech.inAppBrowser;

  return (
    <div className="flex flex-col lg:flex-row h-[100dvh] overflow-hidden overscroll-behavior-none bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* ═══ LEFT: Live voice stage ═══ */}
      <section className="relative flex flex-col shrink-0 w-full h-72 lg:h-full lg:w-[64%] overflow-hidden bg-slate-100/60 dark:bg-slate-900/40 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800">
        {/* Status + timer pills */}
        <div className="flex items-center justify-between gap-2 p-2 sm:p-6">
          <StatusPill status={data.status} />
          {isCompleted ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold px-3 py-1.5 rounded-full border bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 shadow-sm">
              Session ended
            </span>
          ) : resuming ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold px-3 py-1.5 rounded-full border bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 shadow-sm">
              Resuming...
            </span>
          ) : timerAuthorityUnknown ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold px-3 py-1.5 rounded-full border bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800 shadow-sm" title="Paused before pause tracking existed; duration cannot be recovered on this device.">
              Timer paused (legacy)
            </span>
          ) : (
            <Timer
              startedAt={data.startedAt}
              questionLimit={data.questionLimit}
              onTimeUp={handleTimeUp}
              isActive={isActive && !resuming && !timerAuthorityUnknown}
              pauseOffsetMs={pauseOffset}
            />
          )}
        </div>

        {/* Center visualizer */}
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-4 sm:gap-8 px-4 py-4">
          <VoiceVisualizer active={isVoiceActive} caption={statusCaption} />
        </div>

        {/* Bottom call controls */}
        <div className="flex items-center justify-center gap-3 sm:gap-4 pb-3 sm:pb-8 pt-1 sm:pt-2 px-4">
          {!isCompleted ? (
            <>
              <StageButton
                label={primaryLabel}
                active={aiSpeaking}
                disabled={!speech.supported || !questionText}
                onClick={() => {
                  if (aiSpeaking) speech.pause();
                  else if (speech.paused) speech.resume();
                  else if (questionText) speech.speak(questionText);
                }}
              >
                {aiSpeaking ? (
                  <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="6" y="5" width="4" height="14" rx="1" />
                    <rect x="14" y="5" width="4" height="14" rx="1" />
                  </svg>
                ) : (
                  <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M8 5.14v13.72a1 1 0 001.53.85l10.76-6.86a1 1 0 000-1.7L9.53 4.29A1 1 0 008 5.14z" />
                  </svg>
                )}
              </StageButton>

              <StageButton
                label="Replay question"
                disabled={!speech.supported || !questionText}
                onClick={() => questionText && speech.speak(questionText)}
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 12a9 9 0 109-9 9 9 0 00-6.36 2.64M3 3v6h6" />
                </svg>
              </StageButton>

              <StageButton
                label={recognition.listening ? 'Stop voice input' : 'Answer with voice'}
                danger={recognition.listening}
                brand
                disabled={!recognition.supported || sending}
                onClick={toggleMic}
              >
                {recognition.listening ? (
                  <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="7" y="7" width="10" height="10" rx="2" />
                  </svg>
                ) : (
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z" />
                  </svg>
                )}
              </StageButton>

              {speech.supported && <VoiceSettingsMenu voices={speech.voices} />}

              <StageButton label="End interview" danger onClick={() => setShowLeaveModal(true)}>
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.956.956 0 010-1.41C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28a11.27 11.27 0 00-2.67-1.85.996.996 0 01-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z" />
                </svg>
              </StageButton>
            </>
          ) : (
            <Button variant="primary" onClick={() => router.push(`/history/${sessionId}`)}>
              View Full Report
            </Button>
          )}
        </div>
      </section>

      {/* ═══ RIGHT: Live transcript sidebar ═══ */}
      <aside className="flex flex-col flex-1 min-h-0 lg:h-full overflow-hidden bg-white dark:bg-slate-950">
        <header className="shrink-0 px-4 pt-3 pb-2 sm:px-5 sm:pt-5 sm:pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">Transcript</h2>
              <p className="text-[11px] sm:text-xs text-slate-400 dark:text-slate-500">
                {isCompleted ? 'Session ended' : `Live conversation · Question ${questionNumber} of ${data.questionLimit}`}
              </p>
            </div>
            <span className="text-[10px] font-semibold px-2 py-1 rounded-full bg-brand-50 dark:bg-brand-950 text-brand-700 dark:text-brand-300 border border-brand-200/60 dark:border-brand-800/60">
              {data.interviewType}
            </span>
          </div>
          <div className="mt-2 h-1 w-full bg-slate-200/70 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-brand-500 to-brand-600 rounded-r-full transition-all duration-500"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </header>

        {/* Message feed */}
        <div ref={feedRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-4 sm:px-5 sm:py-4 sm:space-y-5">
          {voiceLimited && !isCompleted && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-xs leading-relaxed">
              <svg className="w-4 h-4 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
              </svg>
              <span>
                The interviewer&apos;s voice can&apos;t play in this in-app browser.
                Tap the <strong>⋯</strong> menu and choose <strong>Open in browser</strong> (Safari/Chrome) to hear it — everything else works here.
              </span>
            </div>
          )}

          {error && (
            <div role="alert" className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 rounded-xl text-xs">
              {error}
            </div>
          )}

          {answers.map((item, index) => (
            <div key={item.id} className="space-y-3">
              {/* AI Question */}
              <div className="flex items-start gap-2.5">
                <AiAvatar />
                <div className="min-w-0 max-w-[85%]">
                  <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500 mb-1">
                    AI Interviewer · Q{item.questionNumber}
                  </p>
                  <div className="bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm leading-relaxed p-3 rounded-xl rounded-tl-sm whitespace-pre-wrap">
                    {item.question}
                  </div>
                </div>
              </div>

              {/* User Answer */}
              <div className="flex justify-end">
                <div className="max-w-[85%] min-w-0">
                  <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500 mb-1 text-right">You</p>
                  <div className="bg-brand-600 text-white text-sm leading-relaxed p-3 rounded-xl rounded-br-sm whitespace-pre-wrap">
                    {item.userAnswer}
                  </div>
                  <BetterAnswer betterAnswer={item.betterAnswer} />
                  {item.analytics && (
                    <div className="flex flex-wrap justify-end gap-1.5 pt-1">
                      {Object.entries(item.analytics).filter(([, val]) => val != null).map(([key, val]) => (
                        <span key={key} className="text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700">
                          {String(key).replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).trim()}: <strong>{val}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}

          {/* Current active question */}
          {!isCompleted && data.currentQuestion && (
            <div className="flex items-start gap-2.5 fx-enter">
              <AiAvatar />
              <div className="min-w-0 max-w-[88%] w-full">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <p className="text-[11px] font-bold text-brand-600 dark:text-brand-400">
                    AI Interviewer · Question {questionNumber} of {data.questionLimit}
                  </p>
                  <DifficultyBadge difficulty={data.currentQuestion.difficulty} />
                </div>
                <div className="bg-white dark:bg-slate-900 border-2 border-brand-500/40 dark:border-brand-500/50 p-3.5 rounded-xl rounded-tl-sm shadow-sm">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
                    {data.currentQuestion.content}
                  </p>
                  {autoSpeak && speech.supported && (
                    <span className="mt-2 inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      Auto-speak on
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Optimistic user message — appears immediately on send, before the
              server round-trip, so the textarea clears and the reply shows here */}
          {sending && pendingAnswer && (
            <div className="flex justify-end fx-enter">
              <div className="max-w-[85%] min-w-0">
                <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500 mb-1 text-right">You</p>
                <div className="bg-brand-600 text-white text-sm leading-relaxed p-3 rounded-xl rounded-br-sm whitespace-pre-wrap">
                  {pendingAnswer}
                </div>
              </div>
            </div>
          )}

          {/* Completed end state */}
          {isCompleted && (
            <div className="space-y-3 fx-enter">
              <div className="text-xs font-bold uppercase tracking-widest text-emerald-600 dark:text-emerald-400 flex items-center gap-2">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                Interview completed
              </div>
              {finalFeedback && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                  <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500 mb-1">AI Interviewer ? Closing feedback</p>
                  <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">{finalFeedback}</p>
                  <div className="mt-4">
                    <Button variant="primary" size="sm" onClick={() => router.push(`/history/${sessionId}`)}>View Details</Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Evaluation "thinking" bubble — shown while the answer is being scored */}
          {sending && (
            <div className="flex items-start gap-2.5 fx-enter">
              <AiAvatar />
              <div className="min-w-0 max-w-[85%]">
                <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500 mb-1">
                  AI Interviewer
                </p>
                <div className="inline-flex items-center gap-2.5 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-sm leading-relaxed px-3.5 py-3 rounded-xl rounded-tl-sm">
                  <span className="flex items-center gap-1" aria-hidden="true">
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-slate-500 animate-bounce" />
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-slate-500 animate-bounce [animation-delay:0.15s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-slate-500 animate-bounce [animation-delay:0.3s]" />
                  </span>
                  <span className="italic">{evalPhrase || 'thinking'}…</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Answer composer */}
        {!isCompleted && data.currentQuestion && (
          <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 p-3 space-y-2 sm:p-4 sm:space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Your Response
              </label>
              {recognition.listening && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-500 dark:text-rose-400">
                  <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                  Listening…
                </span>
              )}
            </div>

            <Textarea
              rows={2}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !isMobile) {
                  e.preventDefault();
                  submit();
                }
                // On mobile: Enter = new line (default), only Send Answer button submits
              }}
              placeholder={isMobile
                ? 'Type your answer, or tap the mic to speak… (tap Send Answer to submit, Shift+Enter for a new line)'
                : 'Type your answer, or tap the mic to speak… (Enter to send, Shift+Enter for a new line)'}
              maxLength={5000}
            />

            {recognition.listening && recognition.interim && (
              <p className="text-xs italic text-slate-400 dark:text-slate-500">“{recognition.interim}”</p>
            )}

            {recognition.error && (
              <p className="text-xs font-medium text-rose-500 dark:text-rose-400">
                {speechErrorMessage(recognition.error)}
              </p>
            )}

            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={toggleMic}
                  disabled={!recognition.supported}
                  aria-label={recognition.listening ? 'Stop voice input' : 'Answer with voice'}
                  title={
                    recognition.supported
                      ? recognition.listening
                        ? 'Stop voice input'
                        : 'Answer with voice'
                      : 'Voice input is not supported in this browser'
                  }
                  className={`inline-flex items-center justify-center w-11 h-11 rounded-full border transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 active:scale-95 disabled:opacity-40 disabled:pointer-events-none ${
                    recognition.listening
                      ? 'bg-rose-500 text-white border-rose-500 shadow-md shadow-rose-500/30 animate-pulse'
                      : 'bg-brand-600 hover:bg-brand-700 text-white border-brand-600 shadow-sm'
                  }`}
                >
                  {recognition.listening ? (
                    <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <rect x="7" y="7" width="10" height="10" rx="2" />
                    </svg>
                  ) : (
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z" />
                    </svg>
                  )}
                </button>
                <p className={`text-xs ${answer.length > 5000 ? 'text-rose-500' : answer.length > 4500 ? 'text-amber-500' : 'text-slate-400 dark:text-slate-500'}`}>
                  {answer.length} / 5,000
                </p>
              </div>
              <Button
                variant="primary"
                size="md"
                disabled={!answer.trim() || answer.length > 5000 || sending}
                onClick={submit}
                icon={
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                  </svg>
                }
              >
                Send Answer
              </Button>
            </div>
          </div>
        )}
      </aside>

      {/* Leave Chat Modal — only for active/paused sessions */}
      {!isCompleted && (
        <Modal
          open={showLeaveModal}
          onClose={() => setShowLeaveModal(false)}
          title="Leave Interview?"
          description="Pause to resume later, complete to get your evaluation, or delete to remove this session entirely."
        >
          <div className="flex flex-col sm:flex-row gap-2 justify-end mt-6">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowLeaveModal(false)}
              disabled={actionLoading}
            >
              Cancel
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={handlePauseAndLeave}
              loading={actionLoading}
            >
              Pause & Leave
            </Button>
            {isNonResumeActive && (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleRetake}
                loading={actionLoading}
              >
                Retake Interview
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              onClick={handleCompleteAndLeave}
              loading={actionLoading}
            >
              Complete & Leave
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleDeleteAndLeave}
              loading={actionLoading}
              className="text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950 border-rose-200 dark:border-rose-800"
            >
              Delete & Leave
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
