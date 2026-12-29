-- =============================================================================
-- TrimGo (Puducherry) — Phase 1 Migration 0006: Explicit Role Grants
-- =============================================================================
-- Required on newer Supabase Postgres projects where default grants on new
-- tables in `public` are restricted. Row-Level Security (RLS) continues to
-- enforce per-row access control on every table below.
-- =============================================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Service role (server backend & Edge Functions)
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public TO service_role;

-- Public read-only catalog & safe verified barber view (anon + authenticated)
GRANT SELECT ON public.platform_settings TO anon, authenticated;
GRANT SELECT ON public.services TO anon, authenticated;
GRANT SELECT ON public.packages TO anon, authenticated;
GRANT SELECT ON public.package_services TO anon, authenticated;
GRANT SELECT ON public.barber_services TO anon, authenticated;
GRANT SELECT ON public.availability TO anon, authenticated;
GRANT SELECT ON public.verified_barbers_view TO anon, authenticated;

-- Authenticated user-scoped tables (RLS enforces exact owner/barber/admin rules)
GRANT SELECT, UPDATE ON public.users TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_devices TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.barbers TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.verification_documents TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.addresses TO authenticated;
GRANT SELECT ON public.bookings TO authenticated;
GRANT SELECT ON public.booking_items TO authenticated;
GRANT SELECT ON public.booking_status_events TO authenticated;
GRANT SELECT, INSERT ON public.booking_locations TO authenticated;
GRANT SELECT ON public.payments TO authenticated;
GRANT SELECT ON public.refunds TO authenticated;
GRANT SELECT ON public.commissions TO authenticated;
GRANT SELECT, UPDATE ON public.notifications TO authenticated;
GRANT SELECT, INSERT ON public.complaints TO authenticated;
GRANT SELECT ON public.admin_audit_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.user_consents TO authenticated;

-- Sequences & safe RPCs
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_barber_slot_available(uuid, timestamptz, integer, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_account_deletion() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_verified_active_barber(uuid) TO anon, authenticated;
