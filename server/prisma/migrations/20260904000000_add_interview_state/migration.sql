-- Add structured interview-state for competency/follow-up tracking.
ALTER TABLE "interview_sessions"
  ADD COLUMN IF NOT EXISTS "interview_state" JSONB;
