# TrimGo Phase 1 — Deployment Guide (Puducherry)

## 1. Local All-in-One Server (Live Now)
```bash
node trimgo/scripts/preview-server.js
```
Routes:
- `http://localhost:4173/` — Opening Login Page (Customer / Barber / Admin 2FA) + Photorealistic 3D Studio + TrimGo AI
- `http://localhost:4173/home` — Customer Home, Real 3D Studio, **Ask TrimGo AI** button, Services, Verified Barbers, Booking & Live Tracker
- `http://localhost:4173/barber` — Live Barber Partner Portal (Encrypted KYC upload, Online toggle, Jobs, Live GPS ETA, Earnings)
- `http://localhost:4173/admin` — Live 2FA Admin Console (Approvals, Bookings, Users, Pricing, Payments, Refunds, Commissions, Complaints, Audit Logs)
- `http://localhost:4173/designs` — Stitch Prototype & Step 1 Database Explorer
- `http://localhost:4173/api/health` — Live Backend Health Check

## 2. Supabase (Database + Auth + Storage + Edge Functions)
1. Install Supabase CLI (`supabase`), run `supabase link --project-ref <ref>`.
2. Apply migrations `0001`–`0005` via `supabase db push`.
3. Configure Auth providers (Phone OTP 6-digit, Google OAuth, Admin email invite-only with TOTP MFA).
4. Set Edge Function secrets (`RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `GOOGLE_MAPS_API_KEY`, `FCM_SERVER_KEY`, `GEMINI_API_KEY`).
5. Deploy Edge Functions:
   ```bash
   supabase functions deploy razorpay-verify-payment
   supabase functions deploy razorpay-webhook
   ```

## 3. Flutter Apps (Customer & Barber)
Requires Flutter SDK >= 3.3:
- `cd trimgo/apps/customer_app && flutter pub get && flutter build apk --release`
- `cd trimgo/apps/barber_app && flutter pub get && flutter build apk --release`
Copy `real-clipper.jpg`, `real-kit.jpg`, and `real-chair.jpg` into `assets/images/` and optional Blender/Spline `.glb` export into `assets/models/trimgo_clipper.glb`.

## 4. Next.js Admin Web (Vercel)
```bash
cd trimgo/apps/admin_web
npm install && npm run build
```
Set `NEXT_PUBLIC_TRIMGO_API_URL` (or Supabase URL/anon key) in Vercel project environment variables.

## 5. Production Security Checklist
- Replace all dev secrets in `backend/.env` with 32+ byte random values.
- Rotate `TRIMGO_ADMIN_PASSWORD` and `TRIMGO_ADMIN_TOTP_SECRET` (enroll real authenticator app).
- Keep `TRIMGO_ENV=production` so `devOtp` and `devTotp` are never returned in API responses.
- Enable Razorpay live keys & configure webhook URL `https://<domain>/api/webhooks/razorpay` (or Edge Function).
- Verify SSL/HTTPS and strict CORS origins before launch.
