'use client';

import { useEffect, useRef, useState } from 'react';
import { leaderboard } from '../../lib/api';
import { Button, Card, Modal } from '../../components/ui';
import CompareUsers from '../../components/CompareUsers';
import TopNav from '../../components/TopNav';
import { useAuth } from '../../components/AuthProvider';

/* ─────────────────────────────────────────────
   Icons
   ───────────────────────────────────────────── */
const Icons = {
  trophy: (
    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 18.75h-9m9 0a3 3 0 013 3h-15a3 3 0 013-3m9 0v-3.375c0-.621-.503-1.125-1.125-1.125h-.871M7.5 18.75v-3.375c0-.621.504-1.125 1.125-1.125h.872m5.007 0H9.497m5.007 0a7.454 7.454 0 01-.982-3.172M9.497 14.25a7.454 7.454 0 00.981-3.172M5.25 4.236c-.996.178-1.775.996-1.775 1.943v4.286c0 .621.504 1.125 1.125 1.125h8.25c.621 0 1.125-.504 1.125-1.125v-4.286c0-.947-.78-1.765-1.775-1.943M5.25 4.236V3.75A2.25 2.25 0 017.5 1.5h9a2.25 2.25 0 012.25 2.25v.486" />
    </svg>
  ),
  chart: (
    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
    </svg>
  ),
  compare: (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" />
    </svg>
  ),
};

const MEDALS = {
  1: { emoji: '🥇', bg: 'bg-gradient-to-br from-amber-400 to-amber-500', text: 'text-white', ring: 'ring-amber-300 dark:ring-amber-600', scoreColor: 'text-amber-600 dark:text-amber-400' },
  2: { emoji: '🥈', bg: 'bg-gradient-to-br from-slate-300 to-slate-400', text: 'text-white', ring: 'ring-slate-200 dark:ring-slate-600', scoreColor: 'text-slate-600 dark:text-slate-300' },
  3: { emoji: '🥉', bg: 'bg-gradient-to-br from-orange-300 to-orange-400', text: 'text-white', ring: 'ring-orange-200 dark:ring-orange-600', scoreColor: 'text-orange-600 dark:text-orange-400' },
};

/* ─────────────────────────────────────────────
   Loading skeleton
   ───────────────────────────────────────────── */
function LeaderboardSkeleton() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading the leaderboard">
      {/* Podium — mirrors the real top-3 columns (2nd · 1st · 3rd visual order) */}
      <section className="grid grid-cols-3 gap-4 max-w-2xl mx-auto">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`flex flex-col items-center ${i === 1 ? 'pt-0' : i === 2 ? 'pt-6' : 'pt-4'}`}>
            <div className={`${i === 1 ? 'w-16 h-16' : 'w-14 h-14'} rounded-full bg-slate-200 dark:bg-slate-800 animate-pulse mb-3`} />
            <div className="h-3.5 w-20 rounded-full bg-slate-200 dark:bg-slate-800 animate-pulse" />
            <div className="h-7 w-12 rounded-md bg-slate-200 dark:bg-slate-800 animate-pulse mt-2" />
            <div className="h-2.5 w-14 rounded-full bg-slate-200 dark:bg-slate-800 animate-pulse mt-1.5" />
          </div>
        ))}
      </section>

      {/* Ranking rows — same geometry as the real list rows below the podium */}
      <section className="space-y-2 max-w-3xl mx-auto">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 rounded-xl px-5 py-3.5 flex items-center justify-between gap-4 shadow-sm">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse flex-shrink-0" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-3.5 w-28 rounded-full bg-slate-200 dark:bg-slate-800 animate-pulse" />
                <div className="h-2.5 w-44 max-w-full rounded-full bg-slate-200 dark:bg-slate-800 animate-pulse" />
              </div>
            </div>
            <div className="text-right flex-shrink-0 space-y-1.5">
              <div className="h-5 w-10 rounded bg-slate-200 dark:bg-slate-800 animate-pulse ml-auto" />
              <div className="h-2.5 w-8 rounded-full bg-slate-200 dark:bg-slate-800 animate-pulse ml-auto" />
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}

/* ═══════════════════════════════════════════════
   MAIN LEADERBOARD
   ═══════════════════════════════════════════════ */
export default function LeaderboardPage() {
  // Username comes from the shared auth state (single auth.me() per load);
  // the leaderboard itself is public and loads regardless of auth status.
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareWith, setCompareWith] = useState(null);
  const currentUser = user?.username || null;
  const loadedRef = useRef(false);

  const openCompare = (username = null) => {
    setCompareWith(username);
    setCompareOpen(true);
  };

  // Load once per mount (dev StrictMode double-invokes effects — guard so the
  // public leaderboard request is never fired twice).
  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const lbRes = await leaderboard.list(50);
      setRows(lbRes.data || []);
    } catch (err) {
      setError('Failed to load the leaderboard. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const top3 = rows.slice(0, 3);
  const rest = rows.slice(3);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors pb-16">
      <TopNav />

      <main className="max-w-5xl mx-auto py-10 px-4 sm:px-6 space-y-8">

        {/* ─── Header ─── */}
        <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
              Leaderboard
            </h1>
            <p className="text-sm sm:text-base text-slate-500 dark:text-slate-400 mt-1">
              Top candidates ranked by overall average interview performance.
            </p>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            {rows.length >= 2 && (
              <Button
                variant="primary"
                size="md"
                onClick={() => openCompare(null)}
                icon={Icons.compare}
                className="shadow-sm shadow-brand-500/20"
              >
                Compare
              </Button>
            )}
            {currentUser && (
              <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                <span className="w-2 h-2 rounded-full bg-brand-500 animate-pulse" />
                Signed in as <span className="font-semibold text-slate-900 dark:text-slate-100">{currentUser}</span>
              </div>
            )}
          </div>
        </section>

        {/* ─── Error banner (only when stale rows are still shown below) ─── */}
        {error && rows.length > 0 && (
          <div role="alert" className="p-4 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 rounded-2xl text-sm flex items-center justify-between gap-3">
            <span>Couldn't refresh the leaderboard. Showing your last loaded results.</span>
            <Button variant="outline" size="sm" onClick={load}>Retry</Button>
          </div>
        )}

        {loading ? (
          <LeaderboardSkeleton />
        ) : error ? (
          /* ─── Friendly error (no raw backend messages) ─── */
          <Card className="max-w-lg mx-auto p-10 text-center space-y-4">
            <div className="w-16 h-16 bg-rose-50 dark:bg-rose-950/40 rounded-2xl flex items-center justify-center mx-auto text-rose-500 dark:text-rose-400">
              {Icons.trophy}
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              Couldn't load the leaderboard
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              Something went wrong while fetching the rankings. Check your connection and try again.
            </p>
            <div className="pt-2">
              <Button variant="primary" onClick={load}>Try Again</Button>
            </div>
          </Card>
        ) : rows.length === 0 ? (
          /* ─── Empty State ─── */
          <Card className="max-w-lg mx-auto p-10 text-center space-y-4">
            <div className="w-16 h-16 bg-brand-50 dark:bg-brand-950/40 rounded-2xl flex items-center justify-center mx-auto text-brand-500 dark:text-brand-400">
              {Icons.trophy}
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              No leaderboard entries yet
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              Complete any core interview session to qualify for the global leaderboard.
            </p>
          </Card>
        ) : (
          <>
            {/* ─── Top 3 Podium ─── */}
            {top3.length > 0 && (
              <section className="grid grid-cols-3 gap-4 max-w-2xl mx-auto">
                {/* Reorder: 2nd, 1st, 3rd for visual podium */}
                {[top3[1], top3[0], top3[2]].filter(Boolean).map((row, i) => {
                  const actualRank = row.rank;
                  const medal = MEDALS[actualRank];
                  const isCurrent = currentUser && row.username === currentUser;
                  // Visual order: index 0 = 2nd place (shorter), index 1 = 1st place (tallest), index 2 = 3rd place (shortest)
                  const heights = ['pt-4', 'pt-0', 'pt-6'];
                  const avatarSizes = ['w-14 h-14', 'w-18 h-18', 'w-14 h-14'];
                  const avatarSize = actualRank === 1 ? 'w-18 h-18 text-xl' : 'w-14 h-14 text-base';

                  return (
                    <div key={row.username} className={`flex flex-col items-center ${heights[i]}`}>
                      {/* Avatar */}
                      <div className={`relative ${avatarSize} rounded-full flex items-center justify-center font-extrabold shadow-lg ring-4 ${medal.ring} ${medal.bg} ${medal.text} mb-3 transition-transform hover:scale-105`}>
                        {medal.emoji}
                      </div>

                      {/* Name */}
                      <p className={`text-sm font-bold text-center truncate max-w-full ${isCurrent ? 'text-brand-600 dark:text-brand-400' : 'text-slate-900 dark:text-slate-100'}`}>
                        {row.username}
                        {isCurrent && <span className="text-xs ml-1 text-brand-600 dark:text-brand-400">(You)</span>}
                      </p>

                      {/* Score */}
                      <p className={`text-2xl font-black mt-1 ${medal.scoreColor}`}>
                        {row.averageScore}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">avg score</p>
                    </div>
                  );
                })}
              </section>
            )}

            {/* ─── Divider ─── */}
            {rest.length > 0 && (
              <div className="max-w-3xl mx-auto">
                <div className="h-px bg-gradient-to-r from-transparent via-slate-200 dark:via-slate-800 to-transparent" />
              </div>
            )}

            {/* ─── Rest of leaderboard ─── */}
            {rest.length > 0 && (
              <section className="space-y-2 max-w-3xl mx-auto">
                {rest.map((row) => {
                  const isCurrent = currentUser && row.username === currentUser;
                  return (
                    <div
                      key={row.username}
                      className={`bg-white dark:bg-slate-900 border rounded-xl px-5 py-3.5 flex items-center justify-between gap-4 transition-all duration-200 shadow-sm hover:shadow-md ${
                        isCurrent
                          ? 'border-brand-500 ring-2 ring-brand-500/20 dark:ring-brand-500/30'
                          : 'border-slate-200/80 dark:border-slate-800/80'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {/* Rank */}
                        <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center flex-shrink-0">
                          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{row.rank}</span>
                        </div>

                        {/* User info */}
                        <div className="min-w-0">
                          <p className={`text-sm font-bold truncate ${isCurrent ? 'text-brand-600 dark:text-brand-400' : 'text-slate-900 dark:text-slate-100'}`}>
                            {row.username}
                            {isCurrent && (
                              <span className="ml-2 text-xs font-semibold text-brand-700 bg-brand-100 dark:bg-brand-950 dark:text-brand-300 px-2 py-0.5 rounded-full">
                                You
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {row.criteriaCovered}/{row.criteriaTotal || 20} criteria · Tech {row.categoryScores?.TECHNICAL ?? '—'} · HR {row.categoryScores?.HR ?? '—'} · Apt {row.categoryScores?.APTITUDE ?? '—'} · Resume {row.categoryScores?.RESUME ?? '—'}
                          </p>
                        </div>
                      </div>

                      {/* Score + compare */}
                      <div className="flex items-center gap-3 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => openCompare(row.username)}
                          aria-label={`Compare with ${row.username}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white shadow-sm shadow-brand-500/20 transition-colors"
                        >
                          {Icons.compare}
                          <span className="hidden sm:inline">Compare</span>
                        </button>
                        <div className="text-right flex-shrink-0 min-w-[4.5rem]">
                          <p className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">{row.averageScore}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">avg</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </section>
            )}
          </>
        )}
      </main>

      {/* ─── Compare Users modal ─── */}
      <Modal
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        title="Compare Users"
        description="Head-to-head skill breakdown across categories and competencies."
        size="full"
      >
        {rows.length >= 2 && (
          <CompareUsers rows={rows} currentUser={currentUser} initialB={compareWith} />
        )}
      </Modal>
    </div>
  );
}
