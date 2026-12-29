-- =============================================================================
-- TrimGo (Puducherry) — Phase 1 Migration 0002: Core Schema, Constraints & Triggers
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.users (
  id                uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role              public.user_role NOT NULL DEFAULT 'customer',
  full_name         text CHECK (full_name IS NULL OR char_length(trim(full_name)) BETWEEN 2 AND 120),
  phone             text UNIQUE CHECK (phone IS NULL OR phone ~ '^\+91[6-9][0-9]{9}$'),
  email             text UNIQUE CHECK (email IS NULL OR email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  avatar_url        text,
  phone_verified    boolean NOT NULL DEFAULT false,
  is_active         boolean NOT NULL DEFAULT true,
  mfa_enabled       boolean NOT NULL DEFAULT false,
  last_login_at     timestamptz,
  deleted_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at        timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_users_role ON public.users (role) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_users_phone ON public.users (phone) WHERE phone IS NOT NULL;

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_phone text;
BEGIN
  v_phone := NULLIF(NEW.phone, '');
  IF v_phone IS NOT NULL AND v_phone NOT LIKE '+%' THEN
    v_phone := '+' || v_phone;
  END IF;

  INSERT INTO public.users (id, role, full_name, phone, email, phone_verified)
  VALUES (
    NEW.id,
    'customer',
    NULLIF(COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name'), ''),
    v_phone,
    NULLIF(NEW.email, ''),
    (NEW.phone_confirmed_at IS NOT NULL)
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

CREATE TABLE IF NOT EXISTS public.platform_settings (
  id                                 smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  launch_city                        text NOT NULL DEFAULT 'Puducherry',
  currency                           text NOT NULL DEFAULT 'INR' CHECK (char_length(currency) = 3),
  default_commission_pct             numeric(5,2) NOT NULL DEFAULT 20.00 CHECK (default_commission_pct BETWEEN 0 AND 100),
  default_travel_fee_paise           integer NOT NULL DEFAULT 4900 CHECK (default_travel_fee_paise >= 0),
  hygiene_kit_fee_paise              integer NOT NULL DEFAULT 0 CHECK (hygiene_kit_fee_paise >= 0),
  tax_gst_pct                        numeric(5,2) NOT NULL DEFAULT 0.00 CHECK (tax_gst_pct BETWEEN 0 AND 28),
  default_travel_buffer_before_mins  integer NOT NULL DEFAULT 15 CHECK (default_travel_buffer_before_mins BETWEEN 0 AND 120),
  default_travel_buffer_after_mins   integer NOT NULL DEFAULT 15 CHECK (default_travel_buffer_after_mins BETWEEN 0 AND 120),
  free_cancel_window_mins            integer NOT NULL DEFAULT 120 CHECK (free_cancel_window_mins >= 0),
  late_cancel_refund_pct             numeric(5,2) NOT NULL DEFAULT 50.00 CHECK (late_cancel_refund_pct BETWEEN 0 AND 100),
  on_the_way_cancel_refund_pct       numeric(5,2) NOT NULL DEFAULT 0.00 CHECK (on_the_way_cancel_refund_pct BETWEEN 0 AND 100),
  no_show_refund_pct                 numeric(5,2) NOT NULL DEFAULT 0.00 CHECK (no_show_refund_pct BETWEEN 0 AND 100),
  max_reschedules_per_booking        integer NOT NULL DEFAULT 2 CHECK (max_reschedules_per_booking BETWEEN 0 AND 10),
  min_reschedule_notice_mins         integer NOT NULL DEFAULT 60 CHECK (min_reschedule_notice_mins >= 0),
  max_advance_booking_days           integer NOT NULL DEFAULT 30 CHECK (max_advance_booking_days BETWEEN 1 AND 90),
  barber_request_timeout_mins        integer NOT NULL DEFAULT 10 CHECK (barber_request_timeout_mins BETWEEN 1 AND 60),
  otp_expiry_seconds                 integer NOT NULL DEFAULT 300 CHECK (otp_expiry_seconds = 300),
  otp_resend_cooldown_seconds        integer NOT NULL DEFAULT 30 CHECK (otp_resend_cooldown_seconds = 30),
  otp_max_attempts                   integer NOT NULL DEFAULT 5 CHECK (otp_max_attempts BETWEEN 3 AND 10),
  hygiene_guidelines_version         text NOT NULL DEFAULT '2026-v1',
  hygiene_guidelines_url             text,
  updated_by                         uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at                         timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE TRIGGER trg_platform_settings_updated_at
  BEFORE UPDATE ON public.platform_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.user_devices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  fcm_token    text NOT NULL UNIQUE,
  platform     text NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
  device_label text,
  is_active    boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  created_at   timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_user_devices_user ON public.user_devices (user_id) WHERE is_active = true;

CREATE TABLE IF NOT EXISTS public.otp_rate_limits (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone          text NOT NULL CHECK (phone ~ '^\+91[6-9][0-9]{9}$'),
  purpose        public.otp_purpose NOT NULL DEFAULT 'login',
  otp_hash       text,
  attempts       integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts   integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 3 AND 10),
  expires_at     timestamptz NOT NULL,
  last_sent_at   timestamptz NOT NULL DEFAULT timezone('utc', now()),
  locked_until   timestamptz,
  consumed_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_otp_rate_limits_phone ON public.otp_rate_limits (phone, purpose, created_at DESC);

CREATE TABLE IF NOT EXISTS public.barbers (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 uuid NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  display_name            text NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 2 AND 100),
  bio                     text,
  specialty               text NOT NULL DEFAULT 'Classic Cuts & Grooming',
  experience_years        smallint NOT NULL DEFAULT 0 CHECK (experience_years BETWEEN 0 AND 60),
  service_area            text NOT NULL DEFAULT 'White Town',
  city                    text NOT NULL DEFAULT 'Puducherry',
  base_lat                double precision CHECK (base_lat IS NULL OR base_lat BETWEEN -90 AND 90),
  base_lng                double precision CHECK (base_lng IS NULL OR base_lng BETWEEN -180 AND 180),
  service_radius_km       numeric(5,2) NOT NULL DEFAULT 8.00 CHECK (service_radius_km BETWEEN 0.5 AND 50),
  profile_photo_url       text,
  languages               text[] NOT NULL DEFAULT ARRAY['English', 'Tamil'],
  verification_status     public.verification_status NOT NULL DEFAULT 'pending',
  rejection_reason        text,
  hygiene_pledge_version  text,
  hygiene_pledge_accepted_at timestamptz,
  approved_by             uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at             timestamptz,
  is_online               boolean NOT NULL DEFAULT false,
  is_active               boolean NOT NULL DEFAULT true,
  commission_override_pct numeric(5,2) CHECK (commission_override_pct IS NULL OR commission_override_pct BETWEEN 0 AND 100),
  rating_avg              numeric(3,2) NOT NULL DEFAULT 0.00 CHECK (rating_avg BETWEEN 0 AND 5),
  review_count            integer NOT NULL DEFAULT 0 CHECK (review_count >= 0),
  completed_jobs_count    integer NOT NULL DEFAULT 0 CHECK (completed_jobs_count >= 0),
  CONSTRAINT barbers_online_requires_approved CHECK (
    is_online = false OR (verification_status = 'approved' AND is_active = true)
  ),
  created_at              timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at              timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_barbers_public_lookup
  ON public.barbers (city, service_area, is_online)
  WHERE verification_status = 'approved' AND is_active = true;

CREATE INDEX IF NOT EXISTS idx_barbers_verification_queue
  ON public.barbers (verification_status, created_at);

CREATE TRIGGER trg_barbers_updated_at
  BEFORE UPDATE ON public.barbers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.verification_documents (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  barber_id           uuid NOT NULL REFERENCES public.barbers(id) ON DELETE CASCADE,
  doc_type            public.document_type NOT NULL,
  storage_bucket      text NOT NULL DEFAULT 'verification-docs' CHECK (storage_bucket = 'verification-docs'),
  storage_path        text NOT NULL UNIQUE,
  file_sha256         text,
  mime_type           text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  doc_number_last4    text CHECK (doc_number_last4 IS NULL OR char_length(doc_number_last4) = 4),
  is_encrypted        boolean NOT NULL DEFAULT true,
  encryption_key_ref  text,
  status              public.document_status NOT NULL DEFAULT 'pending',
  rejection_reason    text,
  reviewed_by         uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at         timestamptz,
  expires_at          date,
  created_at          timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at          timestamptz NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (barber_id, doc_type)
);

CREATE INDEX IF NOT EXISTS idx_verification_docs_status ON public.verification_documents (status, created_at);

CREATE TRIGGER trg_verification_docs_updated_at
  BEFORE UPDATE ON public.verification_documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.addresses (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  label        public.address_label NOT NULL DEFAULT 'home',
  custom_label text,
  area         text NOT NULL,
  address_line text NOT NULL CHECK (char_length(trim(address_line)) >= 5),
  landmark     text,
  city         text NOT NULL DEFAULT 'Puducherry',
  state        text NOT NULL DEFAULT 'Puducherry',
  postal_code  text NOT NULL CHECK (postal_code ~ '^[1-9][0-9]{5}$'),
  lat          double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng          double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  is_default   boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at   timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_addresses_user ON public.addresses (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_addresses_single_default
  ON public.addresses (user_id) WHERE is_default = true;

CREATE TRIGGER trg_addresses_updated_at
  BEFORE UPDATE ON public.addresses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.services (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                  text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  name                  text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 100),
  category              public.service_category NOT NULL,
  description           text,
  duration_mins         integer NOT NULL CHECK (duration_mins BETWEEN 5 AND 240),
  price_paise           integer NOT NULL CHECK (price_paise > 0),
  hygiene_kit_included  boolean NOT NULL DEFAULT true,
  icon_name             text,
  image_url             text,
  sort_order            integer NOT NULL DEFAULT 100,
  is_featured           boolean NOT NULL DEFAULT false,
  is_active             boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at            timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_services_active_cat ON public.services (category, sort_order) WHERE is_active = true;

CREATE TRIGGER trg_services_updated_at
  BEFORE UPDATE ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.barber_services (
  barber_id   uuid NOT NULL REFERENCES public.barbers(id) ON DELETE CASCADE,
  service_id  uuid NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
  is_offered  boolean NOT NULL DEFAULT true,
  PRIMARY KEY (barber_id, service_id)
);

CREATE TABLE IF NOT EXISTS public.packages (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                 text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  name                 text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 120),
  description          text,
  total_duration_mins  integer NOT NULL CHECK (total_duration_mins BETWEEN 10 AND 360),
  price_paise          integer NOT NULL CHECK (price_paise > 0),
  compare_at_paise     integer CHECK (compare_at_paise IS NULL OR compare_at_paise >= price_paise),
  image_url            text,
  sort_order           integer NOT NULL DEFAULT 100,
  is_active            boolean NOT NULL DEFAULT true,
  created_at           timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at           timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.package_services (
  package_id  uuid NOT NULL REFERENCES public.packages(id) ON DELETE CASCADE,
  service_id  uuid NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
  quantity    smallint NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 5),
  PRIMARY KEY (package_id, service_id)
);

CREATE TRIGGER trg_packages_updated_at
  BEFORE UPDATE ON public.packages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.availability (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  barber_id      uuid NOT NULL REFERENCES public.barbers(id) ON DELETE CASCADE,
  day_of_week    smallint CHECK (day_of_week IS NULL OR day_of_week BETWEEN 0 AND 6),
  specific_date  date,
  start_time     time NOT NULL,
  end_time       time NOT NULL,
  is_available   boolean NOT NULL DEFAULT true,
  reason         text,
  created_at     timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at     timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT availability_rule_xor_date CHECK (
    (day_of_week IS NOT NULL AND specific_date IS NULL) OR
    (day_of_week IS NULL AND specific_date IS NOT NULL)
  ),
  CONSTRAINT availability_time_order CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_availability_barber_dow
  ON public.availability (barber_id, day_of_week) WHERE specific_date IS NULL;
CREATE INDEX IF NOT EXISTS idx_availability_barber_date
  ON public.availability (barber_id, specific_date) WHERE specific_date IS NOT NULL;

CREATE TRIGGER trg_availability_updated_at
  BEFORE UPDATE ON public.availability
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.bookings (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_code               text NOT NULL UNIQUE DEFAULT public.generate_booking_code(),
  customer_id                uuid REFERENCES public.users(id) ON DELETE SET NULL,
  barber_id                  uuid NOT NULL REFERENCES public.barbers(id) ON DELETE RESTRICT,
  address_id                 uuid REFERENCES public.addresses(id) ON DELETE SET NULL,
  service_address_label      text NOT NULL,
  service_address_line       text NOT NULL,
  service_area               text NOT NULL,
  service_city               text NOT NULL DEFAULT 'Puducherry',
  service_lat                double precision NOT NULL CHECK (service_lat BETWEEN -90 AND 90),
  service_lng                double precision NOT NULL CHECK (service_lng BETWEEN -180 AND 180),
  scheduled_start            timestamptz NOT NULL,
  service_duration_mins      integer NOT NULL CHECK (service_duration_mins BETWEEN 5 AND 480),
  travel_buffer_before_mins  integer NOT NULL DEFAULT 15 CHECK (travel_buffer_before_mins BETWEEN 0 AND 120),
  travel_buffer_after_mins   integer NOT NULL DEFAULT 15 CHECK (travel_buffer_after_mins BETWEEN 0 AND 120),
  scheduled_end              timestamptz NOT NULL,
  blocked_from               timestamptz NOT NULL,
  blocked_until              timestamptz NOT NULL,
  blocked_range              tstzrange GENERATED ALWAYS AS (tstzrange(blocked_from, blocked_until, '[)')) STORED,
  subtotal_paise             integer NOT NULL CHECK (subtotal_paise > 0),
  hygiene_kit_fee_paise      integer NOT NULL DEFAULT 0 CHECK (hygiene_kit_fee_paise >= 0),
  travel_fee_paise           integer NOT NULL DEFAULT 0 CHECK (travel_fee_paise >= 0),
  discount_paise             integer NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  tax_paise                  integer NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  total_paise                integer NOT NULL CHECK (total_paise >= 0),
  price_confirmed_by_customer boolean NOT NULL DEFAULT false,
  status                     public.booking_status NOT NULL DEFAULT 'requested',
  payment_method             public.payment_method NOT NULL DEFAULT 'upi',
  customer_notes             text,
  eta_mins                   integer CHECK (eta_mins IS NULL OR eta_mins >= 0),
  reschedule_count           smallint NOT NULL DEFAULT 0 CHECK (reschedule_count >= 0),
  rescheduled_from_start     timestamptz,
  requested_at               timestamptz NOT NULL DEFAULT timezone('utc', now()),
  accepted_at                timestamptz,
  on_the_way_at              timestamptz,
  in_service_at              timestamptz,
  completed_at               timestamptz,
  cancelled_at               timestamptz,
  rejected_at                timestamptz,
  cancelled_by               uuid REFERENCES public.users(id) ON DELETE SET NULL,
  cancel_reason              text,
  rejection_reason           text,
  created_at                 timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at                 timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT bookings_total_matches CHECK (
    total_paise = (subtotal_paise + hygiene_kit_fee_paise + travel_fee_paise + tax_paise - discount_paise)
  ),
  CONSTRAINT bookings_window_valid CHECK (
    blocked_from <= scheduled_start AND scheduled_start < scheduled_end AND scheduled_end <= blocked_until
  ),
  CONSTRAINT bookings_no_barber_overlap
    EXCLUDE USING gist (
      barber_id WITH =,
      blocked_range WITH &&
    )
    WHERE (status IN ('requested', 'accepted', 'on_the_way', 'in_service'))
);

CREATE INDEX IF NOT EXISTS idx_bookings_customer ON public.bookings (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_barber_status ON public.bookings (barber_id, status, scheduled_start);
CREATE INDEX IF NOT EXISTS idx_bookings_active_window ON public.bookings (scheduled_start)
  WHERE status IN ('requested', 'accepted', 'on_the_way', 'in_service');

CREATE TABLE IF NOT EXISTS public.booking_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id        uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  item_type         text NOT NULL CHECK (item_type IN ('service', 'package')),
  service_id        uuid REFERENCES public.services(id) ON DELETE SET NULL,
  package_id        uuid REFERENCES public.packages(id) ON DELETE SET NULL,
  name_snapshot     text NOT NULL,
  duration_mins     integer NOT NULL CHECK (duration_mins > 0),
  unit_price_paise  integer NOT NULL CHECK (unit_price_paise >= 0),
  quantity          smallint NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 10),
  line_total_paise  integer NOT NULL CHECK (line_total_paise = unit_price_paise * quantity),
  created_at        timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT booking_items_ref_check CHECK (
    (item_type = 'service' AND service_id IS NOT NULL AND package_id IS NULL) OR
    (item_type = 'package' AND package_id IS NOT NULL AND service_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_booking_items_booking ON public.booking_items (booking_id);

CREATE OR REPLACE FUNCTION public.bookings_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_barber_ok boolean;
BEGIN
  IF TG_OP = 'INSERT' OR NEW.barber_id IS DISTINCT FROM OLD.barber_id THEN
    SELECT (verification_status = 'approved' AND is_active = true)
      INTO v_barber_ok
      FROM public.barbers
      WHERE id = NEW.barber_id;

    IF NOT COALESCE(v_barber_ok, false) THEN
      RAISE EXCEPTION 'Only verified and active barbers can be booked (barber_id=%).', NEW.barber_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  NEW.scheduled_end := NEW.scheduled_start + (interval '1 minute' * NEW.service_duration_mins);
  NEW.blocked_from  := NEW.scheduled_start - (interval '1 minute' * NEW.travel_buffer_before_mins);
  NEW.blocked_until := NEW.scheduled_end   + (interval '1 minute' * NEW.travel_buffer_after_mins);

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status IN ('completed', 'cancelled', 'rejected') THEN
      RAISE EXCEPTION 'Booking % is in end state "%" and cannot transition to "%".',
        OLD.booking_code, OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;

    IF NOT (
      (OLD.status = 'requested'  AND NEW.status IN ('accepted', 'rejected', 'cancelled')) OR
      (OLD.status = 'accepted'   AND NEW.status IN ('on_the_way', 'cancelled')) OR
      (OLD.status = 'on_the_way' AND NEW.status IN ('in_service', 'cancelled')) OR
      (OLD.status = 'in_service' AND NEW.status IN ('completed', 'cancelled'))
    ) THEN
      RAISE EXCEPTION 'Invalid booking status transition: "%" -> "%" for booking %.',
        OLD.status, NEW.status, OLD.booking_code
        USING ERRCODE = 'check_violation';
    END IF;

    CASE NEW.status
      WHEN 'accepted'   THEN NEW.accepted_at   := COALESCE(NEW.accepted_at, timezone('utc', now()));
      WHEN 'on_the_way' THEN NEW.on_the_way_at := COALESCE(NEW.on_the_way_at, timezone('utc', now()));
      WHEN 'in_service' THEN NEW.in_service_at := COALESCE(NEW.in_service_at, timezone('utc', now()));
      WHEN 'completed'  THEN NEW.completed_at  := COALESCE(NEW.completed_at, timezone('utc', now()));
      WHEN 'cancelled'  THEN NEW.cancelled_at  := COALESCE(NEW.cancelled_at, timezone('utc', now()));
      WHEN 'rejected'   THEN NEW.rejected_at   := COALESCE(NEW.rejected_at, timezone('utc', now()));
      ELSE NULL;
    END CASE;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start
     AND OLD.status NOT IN ('requested', 'accepted') THEN
    RAISE EXCEPTION 'Booking % cannot be rescheduled in status "%".', OLD.booking_code, OLD.status
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.updated_at := timezone('utc', now());
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_bookings_before_write
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.bookings_before_write();

CREATE TABLE IF NOT EXISTS public.booking_status_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id   uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  from_status  public.booking_status,
  to_status    public.booking_status NOT NULL,
  changed_by   uuid REFERENCES public.users(id) ON DELETE SET NULL,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_booking_status_events_booking
  ON public.booking_status_events (booking_id, created_at);

CREATE OR REPLACE FUNCTION public.bookings_log_status_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.booking_status_events (booking_id, from_status, to_status, changed_by, note)
    VALUES (NEW.id, NULL, NEW.status, auth.uid(), 'Booking created');
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.booking_status_events (booking_id, from_status, to_status, changed_by, note)
    VALUES (
      NEW.id,
      OLD.status,
      NEW.status,
      auth.uid(),
      COALESCE(NEW.cancel_reason, NEW.rejection_reason)
    );

    IF NEW.status = 'completed' THEN
      UPDATE public.barbers
        SET completed_jobs_count = completed_jobs_count + 1
        WHERE id = NEW.barber_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_bookings_log_status_event
  AFTER INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.bookings_log_status_event();

CREATE TABLE IF NOT EXISTS public.booking_locations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id   uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  barber_id    uuid NOT NULL REFERENCES public.barbers(id) ON DELETE CASCADE,
  lat          double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng          double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  heading      real CHECK (heading IS NULL OR heading BETWEEN 0 AND 360),
  eta_mins     integer CHECK (eta_mins IS NULL OR eta_mins >= 0),
  recorded_at  timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_booking_locations_latest
  ON public.booking_locations (booking_id, recorded_at DESC);

CREATE OR REPLACE FUNCTION public.enforce_active_tracking_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status public.booking_status;
  v_barber uuid;
BEGIN
  SELECT status, barber_id INTO v_status, v_barber
    FROM public.bookings
    WHERE id = NEW.booking_id;

  IF v_status IS NULL OR v_barber IS DISTINCT FROM NEW.barber_id THEN
    RAISE EXCEPTION 'Invalid booking/barber pair for location update.';
  END IF;

  IF v_status NOT IN ('on_the_way', 'in_service') THEN
    RAISE EXCEPTION 'Location tracking is only allowed when booking status is on_the_way or in_service (current: %).', v_status
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_booking_locations_active_only
  BEFORE INSERT ON public.booking_locations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_active_tracking_only();

CREATE TABLE IF NOT EXISTS public.payments (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id                  uuid NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
  customer_id                 uuid REFERENCES public.users(id) ON DELETE SET NULL,
  receipt_number              text NOT NULL UNIQUE DEFAULT public.generate_receipt_number(),
  method                      public.payment_method NOT NULL,
  status                      public.payment_status NOT NULL DEFAULT 'pending',
  amount_paise                integer NOT NULL CHECK (amount_paise >= 0),
  currency                    text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  razorpay_order_id           text UNIQUE,
  razorpay_payment_id         text UNIQUE,
  razorpay_signature_verified boolean NOT NULL DEFAULT false,
  razorpay_webhook_event_id   text UNIQUE,
  method_meta                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  paid_at                     timestamptz,
  failure_reason              text,
  created_at                  timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at                  timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT payments_no_card_secrets CHECK (
    NOT (method_meta ?| ARRAY['card_number', 'pan', 'number', 'cvv', 'cvc', 'pin', 'expiry', 'exp_month', 'exp_year'])
  )
);

CREATE INDEX IF NOT EXISTS idx_payments_booking ON public.payments (booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON public.payments (status, created_at DESC);

CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.refunds (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id          uuid NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
  booking_id          uuid NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
  requested_by        uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_by         uuid REFERENCES public.users(id) ON DELETE SET NULL,
  amount_paise        integer NOT NULL CHECK (amount_paise > 0),
  refund_pct          numeric(5,2) NOT NULL CHECK (refund_pct BETWEEN 0 AND 100),
  reason              text NOT NULL,
  status              public.refund_status NOT NULL DEFAULT 'requested',
  razorpay_refund_id  text UNIQUE,
  processed_at        timestamptz,
  failure_reason      text,
  created_at          timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at          timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_refunds_booking ON public.refunds (booking_id);
CREATE INDEX IF NOT EXISTS idx_refunds_status ON public.refunds (status, created_at DESC);

CREATE TRIGGER trg_refunds_updated_at
  BEFORE UPDATE ON public.refunds
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.commissions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id           uuid NOT NULL UNIQUE REFERENCES public.bookings(id) ON DELETE RESTRICT,
  barber_id            uuid NOT NULL REFERENCES public.barbers(id) ON DELETE RESTRICT,
  gross_amount_paise   integer NOT NULL CHECK (gross_amount_paise >= 0),
  travel_fee_paise     integer NOT NULL DEFAULT 0 CHECK (travel_fee_paise >= 0),
  commission_pct       numeric(5,2) NOT NULL CHECK (commission_pct BETWEEN 0 AND 100),
  commission_paise     integer NOT NULL CHECK (commission_paise >= 0),
  barber_payout_paise  integer NOT NULL CHECK (barber_payout_paise >= 0),
  status               public.commission_status NOT NULL DEFAULT 'pending',
  payout_reference     text,
  paid_at              timestamptz,
  created_at           timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at           timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT commissions_split_valid CHECK (
    commission_paise + barber_payout_paise = gross_amount_paise
  )
);

CREATE INDEX IF NOT EXISTS idx_commissions_barber_status ON public.commissions (barber_id, status, created_at DESC);

CREATE TRIGGER trg_commissions_updated_at
  BEFORE UPDATE ON public.commissions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.create_commission_on_completion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_comm_pct numeric(5,2);
  v_gross    integer;
  v_comm     integer;
  v_payout   integer;
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
    SELECT COALESCE(b.commission_override_pct, ps.default_commission_pct)
      INTO v_comm_pct
      FROM public.barbers b
      CROSS JOIN public.platform_settings ps
      WHERE b.id = NEW.barber_id AND ps.id = 1;

    v_gross  := GREATEST(NEW.total_paise - NEW.tax_paise, 0);
    v_comm   := round(v_gross * COALESCE(v_comm_pct, 20.00) / 100.0)::integer;
    v_payout := v_gross - v_comm;

    INSERT INTO public.commissions (
      booking_id, barber_id, gross_amount_paise, travel_fee_paise,
      commission_pct, commission_paise, barber_payout_paise, status
    )
    VALUES (
      NEW.id, NEW.barber_id, v_gross, NEW.travel_fee_paise,
      COALESCE(v_comm_pct, 20.00), v_comm, v_payout, 'payable'
    )
    ON CONFLICT (booking_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_bookings_create_commission
  AFTER UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.create_commission_on_completion();

CREATE TABLE IF NOT EXISTS public.notifications (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  booking_id        uuid REFERENCES public.bookings(id) ON DELETE SET NULL,
  channel           public.notification_channel NOT NULL DEFAULT 'in_app',
  type              text NOT NULL,
  title             text NOT NULL,
  body              text NOT NULL,
  data              jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_read           boolean NOT NULL DEFAULT false,
  read_at           timestamptz,
  push_sent_at      timestamptz,
  push_error        text,
  created_at        timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON public.notifications (user_id, created_at DESC) WHERE is_read = false;
CREATE INDEX IF NOT EXISTS idx_notifications_user_all
  ON public.notifications (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.complaints (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  complaint_code   text NOT NULL UNIQUE DEFAULT ('TG-CMP-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  booking_id       uuid REFERENCES public.bookings(id) ON DELETE SET NULL,
  reporter_id      uuid REFERENCES public.users(id) ON DELETE SET NULL,
  against_user_id  uuid REFERENCES public.users(id) ON DELETE SET NULL,
  category         public.complaint_category NOT NULL,
  severity         public.complaint_severity NOT NULL DEFAULT 'medium',
  subject          text NOT NULL CHECK (char_length(trim(subject)) BETWEEN 3 AND 160),
  description      text NOT NULL CHECK (char_length(trim(description)) >= 10),
  evidence_paths   text[] NOT NULL DEFAULT ARRAY[]::text[],
  status           public.complaint_status NOT NULL DEFAULT 'open',
  assigned_to      uuid REFERENCES public.users(id) ON DELETE SET NULL,
  resolution_note  text,
  resolved_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at       timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_complaints_status ON public.complaints (status, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_reporter ON public.complaints (reporter_id, created_at DESC);

CREATE TRIGGER trg_complaints_updated_at
  BEFORE UPDATE ON public.complaints
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id     uuid REFERENCES public.users(id) ON DELETE SET NULL,
  action       text NOT NULL,
  target_table text NOT NULL,
  target_id    text,
  old_values   jsonb,
  new_values   jsonb,
  created_at   timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created ON public.admin_audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_target ON public.admin_audit_logs (target_table, target_id);
