const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadEnv } = require('../backend/env');

// Load trimgo/backend/.env before requiring backend modules so secrets & API keys apply everywhere
const envInfo = loadEnv();

const { handleApiRequest } = require('../backend/router');
const { loadDb } = require('../backend/store');
const { getIntegrationStatus } = require('../backend/supabase_client');
const { hydrateDbFromSupabase } = require('../backend/supabase_sync');

const PORT = Number(process.env.PORT) || 4173;
const ROOT = path.resolve(__dirname, '..');
const WEB_ROOT = path.join(ROOT, 'web');
const DESIGNS_ROOT = path.join(ROOT, 'docs', 'designs');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.sql': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.toml': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon'
};

const STITCH_REDIRECTS = {
  '/stitch_trimgo_grooming_platform_design/splash-onboarding/SplashOnboarding.html':
    '/stitch_trimgo_grooming_platform_design/1._splash_onboarding/code.html',
  '/stitch_trimgo_grooming_platform_design/customer-login/CustomerLogin.html':
    '/stitch_trimgo_grooming_platform_design/2._customer_login_otp/code.html',
  '/stitch_trimgo_grooming_platform_design/customer-home/CustomerHome.html':
    '/stitch_trimgo_grooming_platform_design/3._customer_home/code.html',
  '/stitch_trimgo_grooming_platform_design/barber-selection/BarberSelection.html':
    '/stitch_trimgo_grooming_platform_design/4._barber_slot_selection/code.html',
  '/stitch_trimgo_grooming_platform_design/booking-checkout/BookingCheckout.html':
    '/stitch_trimgo_grooming_platform_design/5._price_summary_payment/code.html',
  '/stitch_trimgo_grooming_platform_design/booking-confirmation/BookingConfirmation.html':
    '/stitch_trimgo_grooming_platform_design/6._booking_confirmation_tracking/code.html'
};

function resolveSafe(baseDir, relUrl) {
  const cleanRel = decodeURIComponent(relUrl).replace(/^\/+/, '');
  const full = path.resolve(baseDir, cleanRel);
  if (full !== baseDir && !full.startsWith(baseDir + path.sep)) {
    return null;
  }
  return full;
}

// Initialize local backend store on boot, then hydrate live rows from Supabase PostgreSQL
const db = loadDb();
hydrateDbFromSupabase(db).then((res) => {
  if (res.hydrated) {
    console.log(`[Supabase Sync] Live hydrated: ${res.services} services, ${res.packages} packages, ${res.barbers} barbers, ${res.bookings} bookings`);
  }
});

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);
  const pathname = reqUrl.pathname;

  // Mount real Phase 1 backend REST API at /api/*
  if (pathname.startsWith('/api/')) {
    await handleApiRequest(req, res, reqUrl);
    return;
  }

  if (STITCH_REDIRECTS[pathname]) {
    res.writeHead(302, { Location: STITCH_REDIRECTS[pathname] });
    res.end();
    return;
  }

  if (pathname === '/hub' || pathname === '/hub/' || pathname === '/hub.html') {
    res.writeHead(302, { Location: '/' });
    res.end();
    return;
  }

  let filePath = null;
  if (pathname === '/' || pathname === '/index.html' || pathname === '/login' || pathname === '/login/' || pathname === '/login.html') {
    filePath = path.join(WEB_ROOT, 'login.html');
  } else if (pathname === '/home' || pathname === '/home/' || pathname === '/app' || pathname === '/app/') {
    filePath = path.join(WEB_ROOT, 'index.html');
  } else if (pathname === '/barber' || pathname === '/barber/') {
    filePath = path.join(WEB_ROOT, 'barber.html');
  } else if (pathname === '/admin' || pathname === '/admin/') {
    filePath = path.join(WEB_ROOT, 'admin.html');
  } else if (pathname === '/designs' || pathname === '/designs/') {
    filePath = path.join(DESIGNS_ROOT, 'index.html');
  } else if (pathname.startsWith('/supabase/') || pathname.startsWith('/docs/')) {
    filePath = resolveSafe(ROOT, pathname);
  } else if (pathname.startsWith('/assets/')) {
    filePath = resolveSafe(WEB_ROOT, pathname);
  } else if (pathname.startsWith('/stitch_trimgo_grooming_platform_design/')) {
    filePath = resolveSafe(DESIGNS_ROOT, pathname);
  } else {
    const webCandidate = resolveSafe(WEB_ROOT, pathname);
    if (webCandidate && fs.existsSync(webCandidate) && !fs.statSync(webCandidate).isDirectory()) {
      filePath = webCandidate;
    } else {
      filePath = resolveSafe(DESIGNS_ROOT, pathname);
    }
  }

  if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Not found: ${pathname}`);
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, () => {
  const status = getIntegrationStatus();
  console.log(`TrimGo 3D website running at http://localhost:${PORT}`);
  console.log(`TrimGo backend API running at http://localhost:${PORT}/api/health`);
  console.log(`Stitch prototype hub running at http://localhost:${PORT}/designs`);
  console.log(`Env loaded: ${envInfo.loaded} (${envInfo.count} vars) | Integrations:`, JSON.stringify(status));
});
