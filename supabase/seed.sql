-- =============================================================================
-- TrimGo (Puducherry) — Phase 1 Seed Data (LOCAL DEVELOPMENT ONLY)
-- =============================================================================

INSERT INTO public.platform_settings (
  id, launch_city, currency, default_commission_pct, default_travel_fee_paise,
  hygiene_kit_fee_paise, tax_gst_pct, default_travel_buffer_before_mins,
  default_travel_buffer_after_mins, free_cancel_window_mins, late_cancel_refund_pct,
  on_the_way_cancel_refund_pct, no_show_refund_pct, max_reschedules_per_booking,
  min_reschedule_notice_mins, max_advance_booking_days, barber_request_timeout_mins,
  otp_expiry_seconds, otp_resend_cooldown_seconds, otp_max_attempts, hygiene_guidelines_version
) VALUES (
  1, 'Puducherry', 'INR', 20.00, 4900, 0, 0.00, 15, 15, 120, 50.00, 0.00, 0.00, 2, 60, 30, 10, 300, 30, 5, '2026-v1'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.services (id, slug, name, category, description, duration_mins, price_paise, hygiene_kit_included, icon_name, sort_order, is_featured, is_active) VALUES
  ('11111111-1111-4111-8111-111111111101', 'classic-haircut',   'Haircut',           'haircut', 'Precision classic cut with neck cleanup and styling finish.',            35, 39900, true, 'content_cut',             10, true,  true),
  ('11111111-1111-4111-8111-111111111102', 'executive-haircut', 'Executive Haircut', 'haircut', 'Tailored fade or scissor cut with wash-style prep and scalp massage.',   45, 49900, true, 'content_cut',             20, true,  true),
  ('11111111-1111-4111-8111-111111111103', 'beard-trim',        'Beard Trim',        'beard',   'Sharp cheek & neckline shaping, length balancing, and beard oil finish.', 25, 24900, true, 'face_retouching_natural', 30, true,  true),
  ('11111111-1111-4111-8111-111111111104', 'classic-shave',     'Shave',             'shave',   'Hot-towel close shave with single-use blade and soothing balm.',         30, 29900, true, 'spa',                     40, true,  true),
  ('11111111-1111-4111-8111-111111111105', 'express-facial',    'Facial',            'facial',  'Deep cleanse, gentle exfoliation, and hydrating coastal-care mask.',     45, 59900, true, 'clean_hands',             50, true,  true),
  ('11111111-1111-4111-8111-111111111106', 'head-massage',      'Head Massage',      'massage', 'Relaxing 30-min oil head and shoulder massage at home or office.',       30, 34900, true, 'self_improvement',        60, false, true),
  ('11111111-1111-4111-8111-111111111107', 'kids-haircut',      'Kids Haircut',      'haircut', 'Gentle, patient styling for children under 12 with sanitized kit.',      25, 29900, true, 'child_care',              70, false, true)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.packages (id, slug, name, description, total_duration_mins, price_paise, compare_at_paise, sort_order, is_active) VALUES
  ('22222222-2222-4222-8222-222222222201', 'essential-grooming-combo', 'Essential Grooming Combo', 'Haircut + Beard Trim + Classic Shave with single-use hygiene kit.',   85,  79900,  94700, 10, true),
  ('22222222-2222-4222-8222-222222222202', 'complete-refresh-package', 'Complete Refresh Package', 'Executive Haircut + Beard Trim + Express Facial at your doorstep.',  110, 114900, 134700, 20, true)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.package_services (package_id, service_id, quantity) VALUES
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 1),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111103', 1),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111104', 1),
  ('22222222-2222-4222-8222-222222222202', '11111111-1111-4111-8111-111111111102', 1),
  ('22222222-2222-4222-8222-222222222202', '11111111-1111-4111-8111-111111111103', 1),
  ('22222222-2222-4222-8222-222222222202', '11111111-1111-4111-8111-111111111105', 1)
ON CONFLICT (package_id, service_id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, aud, role, email, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@trimgo.local', NULL,           NULL,  '{"provider":"email","providers":["email"]}', '{"full_name":"TrimGo Admin"}',     now(), now()),
  ('bbbbbbbb-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'arjun@pondy.local',  '+919842311045', now(), '{"provider":"phone","providers":["phone"]}', '{"full_name":"Arjun Narayanan"}',  now(), now()),
  ('cccccccc-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', NULL,                 '+919842300112', now(), '{"provider":"phone","providers":["phone"]}', '{"full_name":"Karthik Sundaram"}', now(), now()),
  ('cccccccc-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', NULL,                 '+919842300113', now(), '{"provider":"phone","providers":["phone"]}', '{"full_name":"Vignesh Raj"}',      now(), now()),
  ('cccccccc-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', NULL,                 '+919842300114', now(), '{"provider":"phone","providers":["phone"]}', '{"full_name":"Prakash Mani"}',     now(), now()),
  ('cccccccc-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', NULL,                 '+919842300115', now(), '{"provider":"phone","providers":["phone"]}', '{"full_name":"Senthil Kumar"}',    now(), now())
ON CONFLICT (id) DO NOTHING;

UPDATE public.users SET role = 'admin',    full_name = 'TrimGo Admin',     mfa_enabled = true WHERE id = 'aaaaaaaa-0000-4000-8000-000000000001';
UPDATE public.users SET role = 'customer', full_name = 'Arjun Narayanan'                      WHERE id = 'bbbbbbbb-0000-4000-8000-000000000001';
UPDATE public.users SET role = 'barber',   full_name = 'Karthik Sundaram'                     WHERE id = 'cccccccc-0000-4000-8000-000000000001';
UPDATE public.users SET role = 'barber',   full_name = 'Vignesh Raj'                          WHERE id = 'cccccccc-0000-4000-8000-000000000002';
UPDATE public.users SET role = 'barber',   full_name = 'Prakash Mani'                         WHERE id = 'cccccccc-0000-4000-8000-000000000003';
UPDATE public.users SET role = 'barber',   full_name = 'Senthil Kumar'                        WHERE id = 'cccccccc-0000-4000-8000-000000000004';

INSERT INTO public.addresses (id, user_id, label, area, address_line, city, state, postal_code, lat, lng, is_default) VALUES
  ('dddddddd-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000001', 'home',   'White Town', '14 Rue Romain Rolland', 'Puducherry', 'Puducherry', '605001', 11.9338, 79.8350, true),
  ('dddddddd-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000001', 'office', 'Anna Nagar', '42 Kamaraj Salai',      'Puducherry', 'Puducherry', '605005', 11.9369, 79.8111, false)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.barbers (
  id, user_id, display_name, specialty, experience_years, service_area, city,
  base_lat, base_lng, verification_status, hygiene_pledge_version, hygiene_pledge_accepted_at,
  approved_by, approved_at, is_online, is_active, rating_avg, review_count, completed_jobs_count
) VALUES
  ('eeeeeeee-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000001', 'Karthik Sundaram', 'Fade & Scissor Specialist', 7,  'White Town',    'Puducherry', 11.9330, 79.8335, 'approved', '2026-v1', now(), 'aaaaaaaa-0000-4000-8000-000000000001', now(), true,  true, 4.90, 214, 214),
  ('eeeeeeee-0000-4000-8000-000000000002', 'cccccccc-0000-4000-8000-000000000002', 'Vignesh Raj',      'Beard Sculpting & Styling', 5,  'Lawspet',       'Puducherry', 11.9547, 79.8152, 'approved', '2026-v1', now(), 'aaaaaaaa-0000-4000-8000-000000000001', now(), true,  true, 4.80, 168, 168),
  ('eeeeeeee-0000-4000-8000-000000000003', 'cccccccc-0000-4000-8000-000000000003', 'Prakash Mani',     'Classic Cut & Facial',      10, 'Heritage Town', 'Puducherry', 11.9365, 79.8250, 'approved', '2026-v1', now(), 'aaaaaaaa-0000-4000-8000-000000000001', now(), true,  true, 4.90, 310, 310),
  ('eeeeeeee-0000-4000-8000-000000000004', 'cccccccc-0000-4000-8000-000000000004', 'Senthil Kumar',    'Haircut & Shave',           3,  'Muthialpet',    'Puducherry', 11.9495, 79.8322, 'pending',  NULL,      NULL,  NULL,                                   NULL,  false, true, 0.00, 0,   0)
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.availability (barber_id, day_of_week, start_time, end_time, is_available)
SELECT b.id, d.dow, TIME '09:00', TIME '21:00', true
FROM (
  VALUES
    ('eeeeeeee-0000-4000-8000-000000000001'::uuid),
    ('eeeeeeee-0000-4000-8000-000000000002'::uuid),
    ('eeeeeeee-0000-4000-8000-000000000003'::uuid)
) AS b(id)
CROSS JOIN generate_series(0, 6) AS d(dow)
ON CONFLICT DO NOTHING;
