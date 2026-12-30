-- =============================================================================
-- TrimGo (Puducherry) — Migration 0007: Username + Password Auth (No Email OTP)
-- =============================================================================

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS username text,
  ADD COLUMN IF NOT EXISTS password_hash text;

DO $$ BEGIN
  ALTER TABLE public.users
    ADD CONSTRAINT users_username_format CHECK (username IS NULL OR username ~ '^[a-z0-9._-]{3,32}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique
  ON public.users (username)
  WHERE username IS NOT NULL;

-- Protect password hashes from direct browser reads
REVOKE SELECT (password_hash) ON public.users FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.users TO service_role;
