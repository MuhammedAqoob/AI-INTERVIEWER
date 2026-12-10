-- Add server-side pause tracking for interview sessions.
ALTER TABLE "interview_sessions"
  ADD COLUMN IF NOT EXISTS "paused_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "accumulated_pause_ms" INTEGER NOT NULL DEFAULT 0;
