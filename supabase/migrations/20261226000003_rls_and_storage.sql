-- =============================================================================
-- TrimGo (Puducherry) — Phase 1 Migration 0003: Row-Level Security & Storage
-- =============================================================================

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.users WHERE id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = 'admin', false);
$$;

CREATE OR REPLACE FUNCTION public.current_barber_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.barbers WHERE user_id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.protect_user_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Only admins can change user role.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.phone_verified IS DISTINCT FROM OLD.phone_verified THEN
      RAISE EXCEPTION 'phone_verified can only be updated by the server.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'Use the account deletion endpoint to deactivate your account.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_users_protect_cols
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.protect_user_privileged_columns();

CREATE OR REPLACE FUNCTION public.protect_barber_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
       OR NEW.commission_override_pct IS DISTINCT FROM OLD.commission_override_pct
       OR NEW.rating_avg IS DISTINCT FROM OLD.rating_avg
       OR NEW.review_count IS DISTINCT FROM OLD.review_count
       OR NEW.completed_jobs_count IS DISTINCT FROM OLD.completed_jobs_count
       OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Only admins can modify verification, commission, or metric fields on barbers.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_barbers_protect_cols
  BEFORE UPDATE ON public.barbers
  FOR EACH ROW EXECUTE FUNCTION public.protect_barber_privileged_columns();

ALTER TABLE public.users                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_devices           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_rate_limits        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.barbers                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.addresses              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.barber_services        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.packages               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_services       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.availability           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_items          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_status_events  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_locations      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refunds                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commissions            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs       ENABLE ROW LEVEL SECURITY;

CREATE POLICY users_select_self_or_admin ON public.users
  FOR SELECT USING (id = auth.uid() OR public.is_admin());
CREATE POLICY users_update_self_or_admin ON public.users
  FOR UPDATE USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());
CREATE POLICY users_select_for_active_barber_job ON public.users
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.customer_id = users.id
        AND b.barber_id = public.current_barber_id()
        AND b.status IN ('requested', 'accepted', 'on_the_way', 'in_service')
    )
  );

CREATE POLICY platform_settings_read_all ON public.platform_settings
  FOR SELECT USING (true);
CREATE POLICY platform_settings_admin_update ON public.platform_settings
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY user_devices_owner_all ON public.user_devices
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY user_devices_admin_read ON public.user_devices
  FOR SELECT USING (public.is_admin());

CREATE POLICY otp_rate_limits_admin_read ON public.otp_rate_limits
  FOR SELECT USING (public.is_admin());

CREATE POLICY barbers_select_verified_public ON public.barbers
  FOR SELECT USING (verification_status = 'approved' AND is_active = true);
CREATE POLICY barbers_select_self_or_admin ON public.barbers
  FOR SELECT USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY barbers_insert_self ON public.barbers
  FOR INSERT WITH CHECK (
    user_id = auth.uid()
    AND verification_status = 'pending'
    AND is_online = false
  );
CREATE POLICY barbers_update_self_or_admin ON public.barbers
  FOR UPDATE USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid() OR public.is_admin());

CREATE POLICY verification_docs_select_owner_or_admin ON public.verification_documents
  FOR SELECT USING (barber_id = public.current_barber_id() OR public.is_admin());
CREATE POLICY verification_docs_insert_owner ON public.verification_documents
  FOR INSERT WITH CHECK (
    barber_id = public.current_barber_id()
    AND status = 'pending'
    AND is_encrypted = true
  );
CREATE POLICY verification_docs_update_admin_only ON public.verification_documents
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY verification_docs_delete_owner_pending_or_admin ON public.verification_documents
  FOR DELETE USING (
    public.is_admin()
    OR (barber_id = public.current_barber_id() AND status IN ('pending', 'rejected'))
  );

CREATE POLICY addresses_owner_all ON public.addresses
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY addresses_admin_read ON public.addresses
  FOR SELECT USING (public.is_admin());

CREATE POLICY services_public_read_active ON public.services
  FOR SELECT USING (is_active = true OR public.is_admin());
CREATE POLICY services_admin_write ON public.services
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY barber_services_public_read ON public.barber_services
  FOR SELECT USING (
    public.is_admin()
    OR barber_id = public.current_barber_id()
    OR EXISTS (
      SELECT 1 FROM public.barbers b
      WHERE b.id = barber_services.barber_id
        AND b.verification_status = 'approved'
        AND b.is_active = true
    )
  );
CREATE POLICY barber_services_owner_or_admin_write ON public.barber_services
  FOR ALL USING (barber_id = public.current_barber_id() OR public.is_admin())
  WITH CHECK (barber_id = public.current_barber_id() OR public.is_admin());

CREATE POLICY packages_public_read_active ON public.packages
  FOR SELECT USING (is_active = true OR public.is_admin());
CREATE POLICY packages_admin_write ON public.packages
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY package_services_public_read ON public.package_services
  FOR SELECT USING (true);
CREATE POLICY package_services_admin_write ON public.package_services
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY availability_read_verified_or_owner_or_admin ON public.availability
  FOR SELECT USING (
    public.is_admin()
    OR barber_id = public.current_barber_id()
    OR EXISTS (
      SELECT 1 FROM public.barbers b
      WHERE b.id = availability.barber_id
        AND b.verification_status = 'approved'
        AND b.is_active = true
    )
  );
CREATE POLICY availability_write_owner_or_admin ON public.availability
  FOR ALL USING (barber_id = public.current_barber_id() OR public.is_admin())
  WITH CHECK (barber_id = public.current_barber_id() OR public.is_admin());

CREATE POLICY bookings_select_participant_or_admin ON public.bookings
  FOR SELECT USING (
    customer_id = auth.uid()
    OR barber_id = public.current_barber_id()
    OR public.is_admin()
  );
CREATE POLICY bookings_admin_all ON public.bookings
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY booking_items_select_participant_or_admin ON public.booking_items
  FOR SELECT USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = booking_items.booking_id
        AND (b.customer_id = auth.uid() OR b.barber_id = public.current_barber_id())
    )
  );
CREATE POLICY booking_items_admin_all ON public.booking_items
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY booking_status_events_select_participant_or_admin ON public.booking_status_events
  FOR SELECT USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = booking_status_events.booking_id
        AND (b.customer_id = auth.uid() OR b.barber_id = public.current_barber_id())
    )
  );

CREATE POLICY booking_locations_select_participant_or_admin ON public.booking_locations
  FOR SELECT USING (
    public.is_admin()
    OR barber_id = public.current_barber_id()
    OR EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = booking_locations.booking_id
        AND b.customer_id = auth.uid()
        AND b.status IN ('on_the_way', 'in_service')
    )
  );
CREATE POLICY booking_locations_insert_assigned_barber ON public.booking_locations
  FOR INSERT WITH CHECK (
    barber_id = public.current_barber_id()
    AND EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = booking_locations.booking_id
        AND b.barber_id = public.current_barber_id()
        AND b.status IN ('on_the_way', 'in_service')
    )
  );

CREATE POLICY payments_select_participant_or_admin ON public.payments
  FOR SELECT USING (
    public.is_admin()
    OR customer_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = payments.booking_id
        AND b.barber_id = public.current_barber_id()
    )
  );
CREATE POLICY payments_admin_all ON public.payments
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY refunds_select_owner_or_admin ON public.refunds
  FOR SELECT USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = refunds.booking_id
        AND b.customer_id = auth.uid()
    )
  );
CREATE POLICY refunds_admin_all ON public.refunds
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY commissions_select_owner_barber_or_admin ON public.commissions
  FOR SELECT USING (barber_id = public.current_barber_id() OR public.is_admin());
CREATE POLICY commissions_admin_all ON public.commissions
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY notifications_select_owner_or_admin ON public.notifications
  FOR SELECT USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY notifications_update_mark_read ON public.notifications
  FOR UPDATE USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid() OR public.is_admin());
CREATE POLICY notifications_admin_insert ON public.notifications
  FOR INSERT WITH CHECK (public.is_admin());

CREATE POLICY complaints_select_reporter_or_admin ON public.complaints
  FOR SELECT USING (reporter_id = auth.uid() OR public.is_admin());
CREATE POLICY complaints_insert_authenticated ON public.complaints
  FOR INSERT WITH CHECK (reporter_id = auth.uid() AND status = 'open');
CREATE POLICY complaints_admin_update ON public.complaints
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY admin_audit_logs_admin_read ON public.admin_audit_logs
  FOR SELECT USING (public.is_admin());

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('verification-docs', 'verification-docs', false, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('complaint-evidence', 'complaint-evidence', false, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('public-media', 'public-media', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY storage_verification_docs_upload_own ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'verification-docs' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY storage_verification_docs_read_own_or_admin ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'verification-docs' AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin()));

CREATE POLICY storage_complaint_evidence_upload_own ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'complaint-evidence' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY storage_complaint_evidence_read_own_or_admin ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'complaint-evidence' AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin()));

CREATE POLICY storage_public_media_read ON storage.objects
  FOR SELECT USING (bucket_id = 'public-media');
CREATE POLICY storage_public_media_upload_own ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'public-media' AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin()));
