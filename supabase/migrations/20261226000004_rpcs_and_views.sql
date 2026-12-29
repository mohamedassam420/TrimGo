-- =============================================================================
-- TrimGo (Puducherry) — Phase 1 Migration 0004: Safe Public Views & Core RPCs
-- =============================================================================

CREATE OR REPLACE VIEW public.verified_barbers_view
WITH (security_invoker = true) AS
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

CREATE OR REPLACE FUNCTION public.is_barber_slot_available(
  p_barber_id uuid,
  p_start timestamptz,
  p_duration_mins integer,
  p_exclude_booking_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_buf_before   integer;
  v_buf_after    integer;
  v_blocked_from timestamptz;
  v_blocked_end  timestamptz;
  v_local_date   date;
  v_local_start  time;
  v_local_end    time;
  v_dow          smallint;
  v_barber_ok    boolean;
  v_has_override boolean;
  v_in_window    boolean;
  v_has_conflict boolean;
BEGIN
  SELECT (verification_status = 'approved' AND is_active = true)
    INTO v_barber_ok
    FROM public.barbers
    WHERE id = p_barber_id;

  IF NOT COALESCE(v_barber_ok, false) THEN
    RETURN false;
  END IF;

  SELECT default_travel_buffer_before_mins, default_travel_buffer_after_mins
    INTO v_buf_before, v_buf_after
    FROM public.platform_settings
    WHERE id = 1;

  v_blocked_from := p_start - (interval '1 minute' * COALESCE(v_buf_before, 15));
  v_blocked_end  := p_start + (interval '1 minute' * (p_duration_mins + COALESCE(v_buf_after, 15)));

  v_local_date  := (p_start AT TIME ZONE 'Asia/Kolkata')::date;
  v_local_start := (p_start AT TIME ZONE 'Asia/Kolkata')::time;
  v_local_end   := ((p_start + (interval '1 minute' * p_duration_mins)) AT TIME ZONE 'Asia/Kolkata')::time;
  v_dow         := extract(dow FROM v_local_date)::smallint;

  SELECT EXISTS (
    SELECT 1 FROM public.availability
    WHERE barber_id = p_barber_id AND specific_date = v_local_date
  ) INTO v_has_override;

  IF v_has_override THEN
    SELECT EXISTS (
      SELECT 1 FROM public.availability
      WHERE barber_id = p_barber_id
        AND specific_date = v_local_date
        AND is_available = true
        AND start_time <= v_local_start
        AND end_time >= v_local_end
    ) AND NOT EXISTS (
      SELECT 1 FROM public.availability
      WHERE barber_id = p_barber_id
        AND specific_date = v_local_date
        AND is_available = false
        AND tstzrange(
              (specific_date + start_time) AT TIME ZONE 'Asia/Kolkata',
              (specific_date + end_time)   AT TIME ZONE 'Asia/Kolkata',
              '[)'
            ) && tstzrange(p_start, p_start + (interval '1 minute' * p_duration_mins), '[)')
    ) INTO v_in_window;
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM public.availability
      WHERE barber_id = p_barber_id
        AND specific_date IS NULL
        AND day_of_week = v_dow
        AND is_available = true
        AND start_time <= v_local_start
        AND end_time >= v_local_end
    ) INTO v_in_window;
  END IF;

  IF NOT COALESCE(v_in_window, false) THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.barber_id = p_barber_id
      AND b.status IN ('requested', 'accepted', 'on_the_way', 'in_service')
      AND (p_exclude_booking_id IS NULL OR b.id <> p_exclude_booking_id)
      AND b.blocked_range && tstzrange(v_blocked_from, v_blocked_end, '[)')
  ) INTO v_has_conflict;

  RETURN NOT v_has_conflict;
END;
$$;

CREATE OR REPLACE FUNCTION public.purge_completed_booking_locations(
  p_older_than interval DEFAULT interval '24 hours'
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted bigint;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin privileges required.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  DELETE FROM public.booking_locations bl
  USING public.bookings b
  WHERE bl.booking_id = b.id
    AND b.status IN ('completed', 'cancelled', 'rejected')
    AND bl.recorded_at < timezone('utc', now()) - p_older_than;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

CREATE OR REPLACE FUNCTION public.request_account_deletion()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_has_active_booking boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.bookings b
    LEFT JOIN public.barbers br ON br.id = b.barber_id
    WHERE (b.customer_id = v_uid OR br.user_id = v_uid)
      AND b.status IN ('requested', 'accepted', 'on_the_way', 'in_service')
  ) INTO v_has_active_booking;

  IF v_has_active_booking THEN
    RAISE EXCEPTION 'Cannot delete account while you have active bookings. Please complete or cancel them first.'
      USING ERRCODE = 'check_violation';
  END IF;

  DELETE FROM public.addresses WHERE user_id = v_uid;
  DELETE FROM public.user_devices WHERE user_id = v_uid;

  UPDATE public.barbers
    SET is_online = false,
        is_active = false,
        display_name = 'Former Barber',
        bio = NULL,
        profile_photo_url = NULL
    WHERE user_id = v_uid;

  UPDATE public.users
    SET full_name = 'Deleted User',
        phone = NULL,
        email = NULL,
        avatar_url = NULL,
        phone_verified = false,
        is_active = false,
        deleted_at = timezone('utc', now())
    WHERE id = v_uid;

  RETURN true;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.bookings;
    EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.booking_locations;
    EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
    EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;
