-- =============================================================================
-- TrimGo (Puducherry) — Phase 1 Migration 0005: Privacy & Security Hardening
-- =============================================================================
-- 1. Adds public.user_consents so explicit, auditable consent is enforced
--    before any face-photo analysis (and for T&C / privacy / marketing).
-- 2. Closes public column exposure on public.barbers (commission_override_pct,
--    rejection_reason, approved_by, base_lat, base_lng, user_id) by routing
--    all public reads through public.verified_barbers_view and checking
--    verification via a boolean SECURITY DEFINER helper.
-- =============================================================================

DO $$ BEGIN
  CREATE TYPE public.consent_type AS ENUM (
    'face_photo_analysis',
    'terms_of_service',
    'privacy_policy',
    'marketing_notifications'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS public.user_consents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  consent_type    public.consent_type NOT NULL,
  policy_version  text NOT NULL CHECK (char_length(trim(policy_version)) BETWEEN 1 AND 32),
  granted         boolean NOT NULL,
  granted_at      timestamptz,
  revoked_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at      timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT user_consents_timestamps_valid CHECK (
    (granted = true AND granted_at IS NOT NULL) OR
    (granted = false)
  ),
  UNIQUE (user_id, consent_type, policy_version)
);

CREATE INDEX IF NOT EXISTS idx_user_consents_user_type
  ON public.user_consents (user_id, consent_type, updated_at DESC);

DROP TRIGGER IF EXISTS trg_user_consents_updated_at ON public.user_consents;
CREATE TRIGGER trg_user_consents_updated_at
  BEFORE UPDATE ON public.user_consents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.user_consents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_consents_owner_select ON public.user_consents;
CREATE POLICY user_consents_owner_select ON public.user_consents
  FOR SELECT USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS user_consents_owner_insert ON public.user_consents;
CREATE POLICY user_consents_owner_insert ON public.user_consents
  FOR INSERT WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS user_consents_owner_update ON public.user_consents;
CREATE POLICY user_consents_owner_update ON public.user_consents
  FOR UPDATE USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- Boolean helper so RLS policies on child tables can check barber verification
-- without exposing private barber columns to anon/other users.
CREATE OR REPLACE FUNCTION public.is_verified_active_barber(p_barber_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.barbers b
    WHERE b.id = p_barber_id
      AND b.verification_status = 'approved'
      AND b.is_active = true
  );
$$;

-- Restrict direct SELECT on public.barbers to owner or admin only.
DROP POLICY IF EXISTS barbers_select_verified_public ON public.barbers;

DROP POLICY IF EXISTS barber_services_public_read ON public.barber_services;
CREATE POLICY barber_services_public_read ON public.barber_services
  FOR SELECT USING (
    public.is_admin()
    OR barber_id = public.current_barber_id()
    OR public.is_verified_active_barber(barber_id)
  );

DROP POLICY IF EXISTS availability_read_verified_or_owner_or_admin ON public.availability;
CREATE POLICY availability_read_verified_or_owner_or_admin ON public.availability
  FOR SELECT USING (
    public.is_admin()
    OR barber_id = public.current_barber_id()
    OR public.is_verified_active_barber(barber_id)
  );

-- Safe public view (runs as owner so it projects ONLY public non-sensitive
-- columns of approved, active barbers).
DROP VIEW IF EXISTS public.verified_barbers_view;
CREATE VIEW public.verified_barbers_view AS
SELECT
  b.id,
  b.display_name,
  b.bio,
  b.specialty,
  b.experience_years,
  b.service_area,
  b.city,
  b.service_radius_km,
  b.profile_photo_url,
  b.languages,
  b.is_online,
  b.rating_avg,
  b.review_count,
  b.completed_jobs_count,
  (b.verification_status = 'approved') AS is_verified
FROM public.barbers b
WHERE b.verification_status = 'approved'
  AND b.is_active = true;

GRANT SELECT ON public.verified_barbers_view TO anon, authenticated;
