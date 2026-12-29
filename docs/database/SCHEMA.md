# TrimGo (Puducherry) — Step 1: Phase 1 Database Schema

All Phase 1 SQL migrations live under `supabase/migrations/` and seed data lives in `supabase/seed.sql`.
Phase 2 tables (`reviews`, `memberships`, `rewards`) remain deferred in [`phase2_deferred_tables.sql`](phase2_deferred_tables.sql).

## Migration Order
1. `20261226000001_extensions_and_types.sql` — `pgcrypto`, `btree_gist`, 16 enums, code sequences (`TG-PY-XXXX`, `TG-INV-YYYY-XXXX`).
2. `20261226000002_phase1_core_schema.sql` — 22 active Phase 1 tables, GiST double-booking lock including travel time, status state machine, auto-commission trigger, active-only tracking trigger.
3. `20261226000003_rls_and_storage.sql` — RLS enabled on all 22 tables, anti-escalation guard triggers, private encrypted buckets (`verification-docs`, `complaint-evidence`), `public-media`.
4. `20261226000004_rpcs_and_views.sql` — `verified_barbers_view`, `is_barber_slot_available()`, `purge_completed_booking_locations()`, `request_account_deletion()`, Realtime publication.
5. `20261226000005_privacy_and_security_hardening.sql` — `consent_type` enum, `user_consents` table (explicit face-photo analysis & policy consent with RLS), `is_verified_active_barber()` helper, and owner-scoped `verified_barbers_view` (closes direct public exposure of `commission_override_pct`, `rejection_reason`, `approved_by`, `base_lat`, `base_lng`, and `user_id` on `public.barbers`).
6. `20261226000006_supabase_role_grants.sql` — Explicit minimal grants for `service_role`, `authenticated`, and `anon` (verified live on Supabase PostgreSQL: `200 OK` on `verified_barbers_view`, `401` blocked on direct `anon` reads of `barbers` and `payments`).
7. `seed.sql` — Puducherry dev seed matching approved Stitch screens (3 verified barbers + 1 pending barber, 7 services, 2 packages, 1 admin, 1 customer).

## Summary Counts (Static Audit)
- **Tables:** 23 (all with RLS enabled, 0 missing)
- **Enums:** 17
- **RLS Policies:** 56
- **Triggers:** 20
- **Functions:** 17
- **Indexes:** 30
- **Storage Buckets:** 3 (`verification-docs`, `complaint-evidence` private; `public-media` public)

## Design Packs Synced (`docs/designs/`)
- `stitch_trimgo_grooming_platform_design/` — 6-screen onboarding → tracking flow (matches uploaded `stitch_trimgo_grooming_platform_design_(1).zip` splash screen byte-for-byte)
- `stitch_trimgo_barber_booking_platform/` — 11-screen expanded pack (`trimgo_home`, `trimgo_otp_login`, `trimgo_location_picker`, `trimgo_barber_slot_selection`, `trimgo_barber_profile`, `trimgo_payment`, `trimgo_booking_tracking`, `trimgo_my_bookings`, `trimgo_cancel_reschedule`, `trimgo_receipt_review`, plus Phase 2 `trimgo_gold_membership`)
