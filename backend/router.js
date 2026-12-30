const { verifyToken } = require('./crypto');
const { loadDb } = require('./store');
const svc = require('./service');

function readRawBody(req, limitBytes = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limitBytes) {
        req.destroy();
        reject(svc.httpError(413, 'Request payload too large.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, data, reqOrigin = '') {
  const configuredOrigin = process.env.TRIMGO_ALLOWED_ORIGIN || '*';
  const allowOrigin = configuredOrigin === '*' ? '*' : (reqOrigin === configuredOrigin ? reqOrigin : configuredOrigin);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Razorpay-Signature',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS'
  });
  res.end(JSON.stringify(data));
}

function extractAuth(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) return null;
  const payload = verifyToken(token);
  if (!payload || !payload.sub) return null;
  if (payload.stage === 'mfa_pending') {
    return { ...payload, isChallengeOnly: true };
  }
  const db = loadDb();
  const record = db.users.find((u) => u.id === payload.sub && u.isActive);
  if (!record) return null;
  const barber = record.role === 'barber' ? db.barbers.find((b) => b.userId === record.id && b.isActive) : null;
  return {
    id: record.id,
    role: record.role,
    mfaVerified: Boolean(payload.mfaVerified),
    barberId: barber ? barber.id : null,
    record
  };
}

async function handleApiRequest(req, res, reqUrl) {
  const method = req.method || 'GET';
  const pathname = reqUrl.pathname;

  if (method === 'OPTIONS') {
    sendJson(res, 204, {});
    return true;
  }

  try {
    // Raw-body webhook route (HMAC verified BEFORE JSON parse)
    if (method === 'POST' && pathname === '/api/webhooks/razorpay') {
      const raw = await readRawBody(req);
      const sig = req.headers['x-razorpay-signature'] || '';
      sendJson(res, 200, svc.handleRazorpayWebhook(raw, sig));
      return true;
    }

    const rawAuth = extractAuth(req);
    const authUser = rawAuth && !rawAuth.isChallengeOnly ? rawAuth : null;
    const challengeUser = rawAuth && rawAuth.isChallengeOnly ? rawAuth : null;

    let body = {};
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
      const raw = await readRawBody(req);
      if (raw.length > 0) {
        try {
          body = JSON.parse(raw.toString('utf8'));
        } catch {
          throw svc.httpError(400, 'Invalid JSON body.');
        }
      }
    }

    const query = Object.fromEntries(reqUrl.searchParams.entries());

    // Public / Bootstrap
    if (method === 'GET' && pathname === '/api/health') return sendJson(res, 200, svc.getHealth()), true;
    if (method === 'GET' && pathname === '/api/config/public') return sendJson(res, 200, require('./supabase_client').getPublicConfig()), true;
    if (method === 'GET' && pathname === '/api/integrations/status') return sendJson(res, 200, require('./supabase_client').getIntegrationStatus()), true;
    if (method === 'GET' && pathname === '/api/bootstrap') return sendJson(res, 200, svc.getBootstrap(authUser)), true;

    // Auth
    if (method === 'POST' && pathname === '/api/auth/register') return sendJson(res, 201, await svc.registerWithPassword(body)), true;
    if (method === 'POST' && pathname === '/api/auth/login') return sendJson(res, 200, await svc.loginWithPassword(body)), true;
    if (method === 'POST' && pathname === '/api/auth/supabase/exchange') return sendJson(res, 200, await svc.exchangeSupabaseSession(body)), true;
    if (method === 'POST' && pathname === '/api/auth/otp/send') return sendJson(res, 200, svc.sendOtp(body)), true;
    if (method === 'POST' && pathname === '/api/auth/otp/verify') return sendJson(res, 200, svc.verifyOtp(body)), true;
    if (method === 'POST' && pathname === '/api/auth/google') return sendJson(res, 200, svc.googleSignIn(body)), true;
    if (method === 'POST' && pathname === '/api/auth/admin/login') return sendJson(res, 200, svc.adminLoginStep1(body)), true;
    if (method === 'POST' && pathname === '/api/auth/admin/verify-2fa') return sendJson(res, 200, svc.adminVerify2fa(body, challengeUser)), true;
    if (method === 'POST' && pathname === '/api/auth/logout') return sendJson(res, 200, { ok: true }), true;
    if (method === 'GET' && pathname === '/api/auth/me') {
      if (!authUser) throw svc.httpError(401, 'Not authenticated.');
      return sendJson(res, 200, svc.getBootstrap(authUser)), true;
    }
    if (method === 'PATCH' && pathname === '/api/auth/profile') return sendJson(res, 200, svc.updateProfile(authUser, body)), true;
    if (method === 'DELETE' && pathname === '/api/auth/account') return sendJson(res, 200, svc.deleteAccount(authUser)), true;

    // Barbers (verified only)
    if (method === 'GET' && pathname === '/api/barbers') return sendJson(res, 200, svc.listVerifiedBarbers()), true;
    let m;
    if ((m = pathname.match(/^\/api\/barbers\/([^/]+)\/slots$/)) && method === 'GET') {
      return sendJson(res, 200, svc.getBarberSlots(m[1], query)), true;
    }

    // Barber self-service
    if (method === 'POST' && pathname === '/api/barber/documents') return sendJson(res, 201, svc.uploadBarberDocument(authUser, body)), true;
    if (method === 'PATCH' && pathname === '/api/barber/online') return sendJson(res, 200, svc.toggleBarberOnline(authUser, body)), true;
    if (method === 'GET' && pathname === '/api/barber/earnings') return sendJson(res, 200, svc.getBarberEarnings(authUser)), true;

    // Bookings
    if (method === 'GET' && pathname === '/api/bookings') return sendJson(res, 200, svc.listBookings(authUser)), true;
    if (method === 'POST' && pathname === '/api/bookings') return sendJson(res, 201, svc.createBooking(authUser, body)), true;
    if ((m = pathname.match(/^\/api\/bookings\/([^/]+)$/)) && method === 'GET') return sendJson(res, 200, svc.getBooking(authUser, m[1])), true;
    if ((m = pathname.match(/^\/api\/bookings\/([^/]+)\/status$/)) && method === 'PATCH') return sendJson(res, 200, svc.transitionBookingStatus(authUser, m[1], body)), true;
    if ((m = pathname.match(/^\/api\/bookings\/([^/]+)\/reschedule$/)) && method === 'POST') return sendJson(res, 200, svc.rescheduleBooking(authUser, m[1], body)), true;
    if ((m = pathname.match(/^\/api\/bookings\/([^/]+)\/cancel$/)) && method === 'POST') return sendJson(res, 200, svc.cancelBooking(authUser, m[1], body)), true;
    if ((m = pathname.match(/^\/api\/bookings\/([^/]+)\/location$/)) && method === 'POST') return sendJson(res, 201, await svc.updateBookingLocation(authUser, m[1], body)), true;
    if ((m = pathname.match(/^\/api\/bookings\/([^/]+)\/receipt$/)) && method === 'GET') return sendJson(res, 200, svc.getBookingReceipt(authUser, m[1])), true;

    // Razorpay Payments
    if (method === 'POST' && pathname === '/api/payments/razorpay/order') return sendJson(res, 201, await svc.initRazorpayOrder(authUser, body)), true;
    if (method === 'POST' && pathname === '/api/payments/razorpay/verify') return sendJson(res, 200, svc.verifyRazorpayPayment(authUser, body)), true;

    // Consents, Notifications, Complaints
    if (method === 'GET' && pathname === '/api/consents') return sendJson(res, 200, svc.getConsents(authUser)), true;
    if (method === 'POST' && pathname === '/api/consents') return sendJson(res, 200, svc.setConsent(authUser, body)), true;
    if (method === 'POST' && pathname === '/api/notifications/read') return sendJson(res, 200, svc.markNotificationsRead(authUser)), true;
    if (method === 'POST' && pathname === '/api/complaints') return sendJson(res, 201, svc.createComplaint(authUser, body)), true;

    // AI Grooming & Booking Assistant Chatbot (Gemini / OpenAI / Local Live Grounded)
    if (method === 'POST' && pathname === '/api/ai/chat') return sendJson(res, 200, await svc.aiChat(authUser, body)), true;

    // Admin (requires admin role + verified 2FA!)
    if (method === 'GET' && pathname === '/api/admin/overview') return sendJson(res, 200, svc.adminOverview(authUser)), true;
    if (method === 'GET' && pathname === '/api/admin/barbers') return sendJson(res, 200, svc.adminListBarbers(authUser)), true;
    if ((m = pathname.match(/^\/api\/admin\/barbers\/([^/]+)\/review$/)) && method === 'PATCH') return sendJson(res, 200, svc.adminReviewBarber(authUser, m[1], body)), true;
    if (method === 'PATCH' && pathname === '/api/admin/settings') return sendJson(res, 200, svc.adminUpdateSettings(authUser, body)), true;
    if (method === 'GET' && pathname === '/api/admin/reports') return sendJson(res, 200, svc.adminGetReports(authUser)), true;
    if ((m = pathname.match(/^\/api\/admin\/refunds\/([^/]+)\/process$/)) && method === 'POST') return sendJson(res, 200, svc.adminProcessRefund(authUser, m[1], body)), true;
    if ((m = pathname.match(/^\/api\/admin\/complaints\/([^/]+)\/resolve$/)) && method === 'POST') return sendJson(res, 200, svc.adminResolveComplaint(authUser, m[1], body)), true;
    if ((m = pathname.match(/^\/api\/admin\/commissions\/([^/]+)\/pay$/)) && method === 'POST') return sendJson(res, 200, svc.adminMarkCommissionPaid(authUser, m[1], body)), true;
    if ((m = pathname.match(/^\/api\/admin\/users\/([^/]+)\/status$/)) && method === 'PATCH') return sendJson(res, 200, svc.adminToggleUserActive(authUser, m[1], body)), true;

    sendJson(res, 404, { error: `API route not found: ${method} ${pathname}` });
    return true;
  } catch (err) {
    sendJson(res, err.status || 500, {
      error: err.message || 'Internal server error',
      ...(err.code ? { code: err.code } : {})
    });
    return true;
  }
}

module.exports = { handleApiRequest };
