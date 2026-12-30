const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { loadDb, saveDb, VAULT_DIR } = require('./store');
const sb = require('./supabase_client');
const { getIntegrationStatus } = sb;
const sbSync = require('./supabase_sync');
const {
  hashPassword,
  verifyPassword,
  hashOtp,
  generateOtpCode,
  signToken,
  encryptBuffer,
  computeRazorpayPaymentSignature,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  generateTotp,
  verifyTotp,
  assertNoCardSecrets
} = require('./crypto');
const {
  IS_DEV,
  RAZORPAY_KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET,
  estimateEta,
  createRazorpayOrder,
  callExternalAiModel
} = require('./adapters');

const ALLOWED_TRANSITIONS = {
  requested: ['accepted', 'rejected', 'cancelled'],
  accepted: ['on_the_way', 'cancelled'],
  on_the_way: ['in_service', 'cancelled'],
  in_service: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
  rejected: []
};

const ACTIVE_BOOKING_STATUSES = new Set(['requested', 'accepted', 'on_the_way', 'in_service']);
const VALID_DOC_TYPES = new Set([
  'aadhaar', 'pan', 'driving_license', 'voter_id',
  'selfie_with_id', 'police_clearance', 'hygiene_certificate'
]);
const VALID_CONSENTS = new Set([
  'face_photo_analysis', 'terms_of_service', 'privacy_policy', 'marketing_notifications'
]);

const TIME_SLOTS = [
  { label: '11:30 AM', hour: 11, min: 30 },
  { label: '12:45 PM', hour: 12, min: 45 },
  { label: '4:30 PM', hour: 16, min: 30 },
  { label: '5:15 PM', hour: 17, min: 15 },
  { label: '6:00 PM', hour: 18, min: 0 },
  { label: '6:45 PM', hour: 18, min: 45 },
  { label: '7:30 PM', hour: 19, min: 30 },
  { label: '8:15 PM', hour: 20, min: 15 }
];

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

function normalizeIndianPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  const ten = digits.startsWith('91') && digits.length === 12 ? digits.slice(2) : digits;
  if (!/^[6-9]\d{9}$/.test(ten)) {
    throw httpError(400, 'Please enter a valid 10-digit Indian mobile number (starts with 6–9).', 'INVALID_PHONE');
  }
  return `+91${ten}`;
}

function getUpcomingDates() {
  const now = new Date();
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const out = [];
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  for (let i = 0; i < 4; i++) {
    const d = new Date(now.getTime() + istOffsetMs + i * 86400000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : days[d.getUTCDay()];
    out.push({ id: `${yyyy}-${mm}-${dd}`, label, short: `${d.getUTCDate()} ${months[d.getUTCMonth()]}` });
  }
  return out;
}

function parseSlotToIso(dateId, slotLabel) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateId || ''))) {
    throw httpError(400, 'Invalid booking date format (expected YYYY-MM-DD).', 'INVALID_DATE');
  }
  const slot = TIME_SLOTS.find((s) => s.label === slotLabel);
  if (slot) {
    const hh = String(slot.hour).padStart(2, '0');
    const mm = String(slot.min).padStart(2, '0');
    return `${dateId}T${hh}:${mm}:00+05:30`;
  }
  // Also allow HH:MM 24-hour string
  if (/^\d{2}:\d{2}$/.test(String(slotLabel || ''))) {
    return `${dateId}T${slotLabel}:00+05:30`;
  }
  throw httpError(400, 'Invalid time slot selected.', 'INVALID_SLOT');
}

function publicUserView(u) {
  if (!u) return null;
  return {
    id: u.id,
    role: u.role,
    name: u.fullName,
    username: u.username || null,
    phone: u.phone,
    email: u.email,
    phoneVerified: u.phoneVerified,
    mfaEnabled: Boolean(u.mfaEnabled),
    isActive: u.isActive
  };
}

// Mirrors public.verified_barbers_view (NO private fields!)
function publicBarberView(b) {
  return {
    id: b.id,
    name: b.displayName,
    bio: b.bio,
    specialty: b.specialty,
    area: b.serviceArea,
    city: b.city,
    distanceKm: b.distanceKm,
    serviceRadiusKm: b.serviceRadiusKm,
    experienceYears: b.experienceYears,
    rating: b.ratingAvg,
    reviewCount: b.reviewCount,
    completedJobsCount: b.completedJobsCount,
    online: b.isOnline,
    verified: b.verificationStatus === 'approved',
    languages: b.languages,
    photo: b.profilePhotoUrl,
    initials: b.initials || b.displayName.split(' ').map((x) => x[0]).join('').slice(0, 2).toUpperCase(),
    nextSlot: b.isOnline ? 'Today, 4:30 PM' : 'Offline'
  };
}

function pushNotification(db, { userId, bookingId = null, type, title, body, data = {} }) {
  db.notifications.unshift({
    id: `n-${crypto.randomUUID()}`,
    userId,
    bookingId,
    channel: 'in_app',
    type,
    title,
    body,
    data,
    isRead: false,
    createdAt: new Date().toISOString()
  });
}

function logAudit(db, { actorId, action, targetTable, targetId, oldValues = null, newValues = null }) {
  const entry = {
    id: `aud-${crypto.randomUUID()}`,
    actorId,
    action,
    targetTable,
    targetId: String(targetId || ''),
    oldValues,
    newValues,
    createdAt: new Date().toISOString()
  };
  db.adminAuditLogs.unshift(entry);
  sbSync.syncAuditInsert(entry);
}

function getBarberByUserId(db, userId) {
  return db.barbers.find((b) => b.userId === userId && b.isActive) || null;
}

function checkSlotAvailable(db, { barberId, startIso, durationMins, excludeBookingId = null }) {
  const barber = db.barbers.find((b) => b.id === barberId && b.verificationStatus === 'approved' && b.isActive);
  if (!barber) return { available: false, reason: 'Barber is not verified or active.' };

  const startMs = new Date(startIso).getTime();
  if (Number.isNaN(startMs)) return { available: false, reason: 'Invalid slot timestamp.' };
  const endMs = startMs + durationMins * 60000;
  const bufBefore = db.platformSettings.defaultTravelBufferBeforeMins;
  const bufAfter = db.platformSettings.defaultTravelBufferAfterMins;
  const blockedFromMs = startMs - bufBefore * 60000;
  const blockedUntilMs = endMs + bufAfter * 60000;

  // Check weekly working hours in IST
  const istStart = new Date(startMs + 5.5 * 3600000);
  const dow = istStart.getUTCDay();
  const startHHMM = `${String(istStart.getUTCHours()).padStart(2, '0')}:${String(istStart.getUTCMinutes()).padStart(2, '0')}`;
  const istEnd = new Date(endMs + 5.5 * 3600000);
  const endHHMM = `${String(istEnd.getUTCHours()).padStart(2, '0')}:${String(istEnd.getUTCMinutes()).padStart(2, '0')}`;

  const rules = db.availability.filter((a) => a.barberId === barberId && a.dayOfWeek === dow && a.isAvailable);
  const inWindow = rules.some((r) => r.startTime <= startHHMM && r.endTime >= endHHMM);
  if (!inWindow) {
    return { available: false, reason: 'Outside barber working hours.' };
  }

  // GiST-equivalent interval overlap check INCLUDING travel buffers
  for (const b of db.bookings) {
    if (b.barberId !== barberId) continue;
    if (!ACTIVE_BOOKING_STATUSES.has(b.status)) continue;
    if (excludeBookingId && b.id === excludeBookingId) continue;
    const bFrom = new Date(b.blockedFrom).getTime();
    const bUntil = new Date(b.blockedUntil).getTime();
    if (blockedFromMs < bUntil && bFrom < blockedUntilMs) {
      return {
        available: false,
        reason: `Conflicts with booking ${b.bookingCode} (includes ±${bufBefore}/${bufAfter} min travel buffer).`,
        conflictBookingCode: b.bookingCode
      };
    }
  }

  return {
    available: true,
    blockedFrom: new Date(blockedFromMs).toISOString(),
    blockedUntil: new Date(blockedUntilMs).toISOString(),
    scheduledEnd: new Date(endMs).toISOString()
  };
}

function serializeBooking(db, b) {
  const barber = db.barbers.find((x) => x.id === b.barberId);
  const payment = db.payments.find((p) => p.bookingId === b.id);
  const refund = db.refunds.find((r) => r.bookingId === b.id);
  const commission = db.commissions.find((c) => c.bookingId === b.id);
  return {
    id: b.id,
    code: b.bookingCode,
    invoice: payment ? payment.receiptNumber : `TG-INV-2026-${b.bookingCode.slice(-4)}`,
    customerId: b.customerId,
    barberId: b.barberId,
    barberName: barber ? barber.displayName : 'Barber',
    itemId: b.items?.[0]?.itemId || null,
    itemName: b.items?.[0]?.name || 'Grooming Service',
    durationMins: b.serviceDurationMins,
    dateId: b.dateId,
    dateLabel: b.dateLabel,
    slot: b.slotLabel,
    scheduledStart: b.scheduledStart,
    scheduledEnd: b.scheduledEnd,
    blockedFrom: b.blockedFrom,
    blockedUntil: b.blockedUntil,
    addressLabel: b.serviceAddressLabel,
    addressLine: b.serviceAddressLine,
    area: b.serviceArea,
    subtotalPaise: b.subtotalPaise,
    hygieneKitFeePaise: b.hygieneKitFeePaise,
    travelFeePaise: b.travelFeePaise,
    discountPaise: b.discountPaise,
    taxPaise: b.taxPaise,
    totalPaise: b.totalPaise,
    priceConfirmedByCustomer: b.priceConfirmedByCustomer,
    paymentMethod: b.paymentMethod,
    paymentStatus: payment ? payment.status : 'pending',
    signatureVerified: payment ? payment.razorpaySignatureVerified : false,
    status: b.status,
    rescheduleCount: b.rescheduleCount,
    etaMins: b.etaMins,
    refund: refund ? { id: refund.id, status: refund.status, amountPaise: refund.amountPaise, refundPct: refund.refundPct, reason: refund.reason } : null,
    commission: commission ? { pct: commission.commissionPct, commissionPaise: commission.commissionPaise, barberPayoutPaise: commission.barberPayoutPaise, status: commission.status } : null,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt
  };
}

function issueUserToken(user, extra = {}) {
  return signToken(
    {
      sub: user.id,
      role: user.role,
      mfaVerified: Boolean(extra.mfaVerified)
    },
    3600 * 12
  );
}

function requireAuth(authUser) {
  if (!authUser) throw httpError(401, 'Authentication required.', 'UNAUTHORIZED');
  return authUser;
}

function requireRole(authUser, roles) {
  requireAuth(authUser);
  if (!roles.includes(authUser.role)) {
    throw httpError(403, 'You do not have permission to perform this action.', 'FORBIDDEN');
  }
  return authUser;
}

function requireAdminMfa(authUser) {
  requireRole(authUser, ['admin']);
  if (!authUser.mfaVerified) {
    throw httpError(403, 'Admin two-step verification (2FA) is required.', 'MFA_REQUIRED');
  }
  return authUser;
}

function requireFacePhotoConsent(db, userId) {
  const latest = db.userConsents
    .filter((c) => c.userId === userId && c.consentType === 'face_photo_analysis')
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))[0];
  if (!latest || !latest.granted) {
    throw httpError(403, 'Explicit consent is required before analyzing face photos.', 'CONSENT_REQUIRED');
  }
  return true;
}

// =============================================================================
// Public & Auth Handlers
// =============================================================================

function getHealth() {
  const db = loadDb();
  return {
    ok: true,
    service: 'trimgo-phase1-backend',
    mode: IS_DEV ? 'development' : 'production',
    city: db.platformSettings.launchCity,
    dbTables: 23,
    verifiedBarbers: db.barbers.filter((b) => b.verificationStatus === 'approved' && b.isActive).length,
    bookingsCount: db.bookings.length,
    integrations: getIntegrationStatus(),
    supabaseSync: sbSync.getSyncStats(),
    timestamp: new Date().toISOString()
  };
}

function getBootstrap(authUser) {
  const db = loadDb();
  const visibleBarbers = db.barbers
    .filter((b) => b.verificationStatus === 'approved' && b.isActive)
    .map(publicBarberView);

  const addresses = authUser
    ? db.addresses.filter((a) => a.userId === authUser.id)
    : db.addresses.slice(0, 2).map((a) => ({
        id: a.id, label: a.label, area: a.area, line: a.line, icon: a.icon, isDefault: a.isDefault
      }));

  const notifications = authUser
    ? db.notifications.filter((n) => n.userId === authUser.id || n.userId === null).slice(0, 25)
    : db.notifications.filter((n) => n.userId === null).slice(0, 10);

  const activeBooking = authUser
    ? (() => {
        const b = db.bookings.find((x) =>
          (x.customerId === authUser.id || (authUser.barberId && x.barberId === authUser.barberId)) &&
          ACTIVE_BOOKING_STATUSES.has(x.status)
        );
        return b ? serializeBooking(db, b) : null;
      })()
    : null;

  return {
    mode: IS_DEV ? 'development' : 'production',
    settings: db.platformSettings,
    services: db.services.filter((s) => s.isActive).sort((a, b) => a.sortOrder - b.sortOrder),
    packages: db.packages.filter((p) => p.isActive).sort((a, b) => a.sortOrder - b.sortOrder),
    barbers: visibleBarbers,
    addresses,
    dates: getUpcomingDates(),
    timeSlots: TIME_SLOTS,
    user: authUser ? publicUserView(authUser.record) : null,
    barberProfile: authUser?.role === 'barber' ? getBarberByUserId(db, authUser.id) : null,
    notifications,
    activeBooking
  };
}

function normalizeUsername(raw) {
  const u = String(raw || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(u)) {
    throw httpError(400, 'Username must be 3–32 characters (letters, numbers, dot, dash, underscore).', 'INVALID_USERNAME');
  }
  return u;
}

async function registerWithPassword(body) {
  const db = loadDb();
  const username = normalizeUsername(body.username);
  const password = String(body.password || '');
  const fullName = String(body.fullName || '').trim();
  const roleRequested = body.role === 'barber' ? 'barber' : 'customer';

  if (password.length < 6) {
    throw httpError(400, 'Password must be at least 6 characters long.', 'WEAK_PASSWORD');
  }
  if (fullName.length < 2) {
    throw httpError(400, 'Please enter your full name (at least 2 characters).', 'INVALID_NAME');
  }

  let phone = null;
  if (body.phone !== undefined && String(body.phone).trim() !== '') {
    phone = normalizeIndianPhone(body.phone);
    if (db.users.some((u) => u.phone === phone && u.isActive)) {
      throw httpError(409, 'An account with this mobile number already exists.', 'PHONE_TAKEN');
    }
  }

  // Check both local cache AND live Supabase to guarantee unique usernames
  if (db.users.some((u) => u.username === username)) {
    throw httpError(409, 'That username is already taken. Please choose another.', 'USERNAME_TAKEN');
  }
  if (sb.isConfigured()) {
    try {
      const existing = await sb.select('users', `username=eq.${encodeURIComponent(username)}&select=id&limit=1`);
      if (Array.isArray(existing) && existing.length > 0) {
        throw httpError(409, 'That username is already taken. Please choose another.', 'USERNAME_TAKEN');
      }
    } catch (e) {
      if (e.status === 409) throw e;
    }
  }

  const now = new Date().toISOString();
  const user = {
    id: crypto.randomUUID(),
    role: roleRequested,
    fullName: fullName.slice(0, 120),
    username,
    passwordHash: hashPassword(password),
    phone,
    email: null,
    phoneVerified: false,
    isActive: true,
    mfaEnabled: false,
    lastLoginAt: now,
    createdAt: now,
    updatedAt: now
  };

  let barberProfile = null;
  if (roleRequested === 'barber') {
    barberProfile = {
      id: crypto.randomUUID(),
      userId: user.id,
      displayName: user.fullName,
      bio: '',
      specialty: 'Haircut & Grooming',
      experienceYears: 0,
      serviceArea: 'White Town',
      city: 'Puducherry',
      distanceKm: 1.5,
      baseLat: 11.9338,
      baseLng: 79.8350,
      serviceRadiusKm: 8,
      profilePhotoUrl: null,
      initials: user.fullName.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase(),
      languages: ['English', 'Tamil'],
      verificationStatus: 'pending',
      rejectionReason: null,
      hygienePledgeVersion: null,
      hygienePledgeAcceptedAt: null,
      approvedBy: null,
      approvedAt: null,
      isOnline: false,
      isActive: true,
      commissionOverridePct: null,
      ratingAvg: 0,
      reviewCount: 0,
      completedJobsCount: 0
    };
  }

  // Persist directly to Supabase first (awaited so signup is guaranteed in DB!)
  if (sb.isConfigured()) {
    await sbSync.saveUserNow(user);
  }

  db.users.push(user);
  if (barberProfile) {
    db.barbers.push(barberProfile);
    sbSync.syncBarberUpsert(barberProfile);
  }
  saveDb(db);

  const token = issueUserToken(user, { mfaVerified: false });
  return {
    token,
    isNewUser: true,
    storedInSupabase: sb.isConfigured(),
    user: publicUserView(user),
    barberProfile
  };
}

async function loginWithPassword(body) {
  const db = loadDb();
  const username = normalizeUsername(body.username);
  const password = String(body.password || '');
  if (!password) throw httpError(400, 'Please enter your password.', 'PASSWORD_REQUIRED');

  let user = db.users.find((u) => u.username === username && u.isActive);

  // Pull directly from Supabase if not present in local cache (e.g. after server restart)
  if (!user && sb.isConfigured()) {
    const rows = await sb.select('users', `username=eq.${encodeURIComponent(username)}&is_active=eq.true&limit=1`);
    if (Array.isArray(rows) && rows[0]) {
      const r = rows[0];
      user = {
        id: r.id,
        role: r.role,
        fullName: r.full_name || username,
        username: r.username,
        passwordHash: r.password_hash || null,
        phone: r.phone || null,
        email: r.email || null,
        phoneVerified: Boolean(r.phone_verified),
        isActive: Boolean(r.is_active),
        mfaEnabled: Boolean(r.mfa_enabled),
        createdAt: r.created_at,
        updatedAt: r.updated_at
      };
      db.users.push(user);
    }
  }

  if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
    throw httpError(401, 'Invalid username or password.', 'INVALID_CREDENTIALS');
  }
  if (user.role === 'admin') {
    throw httpError(403, 'Admin accounts must sign in on the Admin tab with 2FA.', 'ADMIN_TAB_REQUIRED');
  }

  user.lastLoginAt = new Date().toISOString();
  user.updatedAt = user.lastLoginAt;
  saveDb(db);
  sbSync.syncUserUpsert(user);

  const barberProfile = user.role === 'barber' ? getBarberByUserId(db, user.id) : null;
  const token = issueUserToken(user, { mfaVerified: false });
  return {
    token,
    user: publicUserView(user),
    barberProfile
  };
}

function sendOtp(body) {
  const db = loadDb();
  const phone = normalizeIndianPhone(body.phone);
  const purpose = ['login', 'phone_verify', 'account_delete'].includes(body.purpose) ? body.purpose : 'login';
  const nowMs = Date.now();
  const cooldownMs = db.platformSettings.otpResendCooldownSeconds * 1000;
  const expiryMs = db.platformSettings.otpExpirySeconds * 1000;

  const latest = db.otpRateLimits.find((r) => r.phone === phone && r.purpose === purpose && !r.consumedAt);
  if (latest) {
    if (latest.lockedUntil && new Date(latest.lockedUntil).getTime() > nowMs) {
      const waitSec = Math.ceil((new Date(latest.lockedUntil).getTime() - nowMs) / 1000);
      throw httpError(429, `Too many invalid attempts. Try again in ${waitSec}s.`, 'OTP_LOCKED');
    }
    const elapsed = nowMs - new Date(latest.lastSentAt).getTime();
    if (elapsed < cooldownMs) {
      const waitSec = Math.ceil((cooldownMs - elapsed) / 1000);
      throw httpError(429, `Please wait ${waitSec}s before requesting another OTP.`, 'OTP_COOLDOWN');
    }
  }

  const code = generateOtpCode(6);
  const otpUuid = crypto.randomUUID();
  const record = {
    id: `otp-${otpUuid}`,
    dbId: otpUuid,
    phone,
    purpose,
    otpHash: hashOtp(phone, purpose, code),
    attempts: 0,
    maxAttempts: db.platformSettings.otpMaxAttempts,
    expiresAt: new Date(nowMs + expiryMs).toISOString(),
    lastSentAt: new Date(nowMs).toISOString(),
    lockedUntil: null,
    consumedAt: null,
    createdAt: new Date(nowMs).toISOString()
  };
  db.otpRateLimits.unshift(record);
  saveDb(db);
  sbSync.syncOtpUpsert(record);

  return {
    sent: true,
    phone,
    expiresInSeconds: db.platformSettings.otpExpirySeconds,
    resendCooldownSeconds: db.platformSettings.otpResendCooldownSeconds,
    maxAttempts: db.platformSettings.otpMaxAttempts,
    // Surfaced strictly in local dev mode so testers can verify real HMAC-checked OTPs without an SMS gateway
    ...(IS_DEV ? { devOtp: code } : {})
  };
}

function verifyOtp(body) {
  const db = loadDb();
  const phone = normalizeIndianPhone(body.phone);
  const otp = String(body.otp || '').trim();
  const roleRequested = body.role === 'barber' ? 'barber' : 'customer';
  const purpose = ['login', 'phone_verify', 'account_delete'].includes(body.purpose) ? body.purpose : 'login';
  const nowMs = Date.now();

  const record = db.otpRateLimits.find((r) => r.phone === phone && r.purpose === purpose && !r.consumedAt);
  if (!record) {
    throw httpError(400, 'No active OTP found for this number. Please request a new OTP.', 'OTP_NOT_FOUND');
  }
  if (record.lockedUntil && new Date(record.lockedUntil).getTime() > nowMs) {
    throw httpError(429, 'Maximum attempts reached. Please wait and request a new OTP.', 'OTP_LOCKED');
  }
  if (new Date(record.expiresAt).getTime() < nowMs) {
    throw httpError(400, 'OTP expired after 5 minutes. Please resend a new code.', 'OTP_EXPIRED');
  }
  if (!/^\d{6}$/.test(otp)) {
    throw httpError(400, 'Enter a valid 6-digit OTP code.', 'OTP_FORMAT');
  }

  const candidateHash = hashOtp(phone, purpose, otp);
  if (candidateHash !== record.otpHash) {
    record.attempts += 1;
    if (record.attempts >= record.maxAttempts) {
      record.lockedUntil = new Date(nowMs + 5 * 60 * 1000).toISOString();
    }
    saveDb(db);
    sbSync.syncOtpUpsert(record);
    throw httpError(
      400,
      `Incorrect OTP (${record.attempts}/${record.maxAttempts} attempts used).`,
      'OTP_INVALID'
    );
  }

  record.consumedAt = new Date(nowMs).toISOString();
  sbSync.syncOtpUpsert(record);

  let user = db.users.find((u) => u.phone === phone && u.isActive);
  let isNewUser = false;
  if (!user) {
    isNewUser = true;
    user = {
      id: crypto.randomUUID(),
      role: roleRequested,
      fullName: roleRequested === 'barber' ? 'New Barber' : 'TrimGo Customer',
      phone,
      email: null,
      phoneVerified: true,
      isActive: true,
      mfaEnabled: false,
      createdAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString()
    };
    db.users.push(user);
  } else {
    user.phoneVerified = true;
    user.updatedAt = new Date(nowMs).toISOString();
    // Prevent non-admin privilege escalation to admin via phone OTP
    if (user.role === 'admin') {
      throw httpError(403, 'Admin accounts must sign in with email and 2FA.', 'ROLE_MISMATCH');
    }
  }

  let barberProfile = null;
  if (user.role === 'barber') {
    barberProfile = getBarberByUserId(db, user.id);
    if (!barberProfile) {
      barberProfile = {
        id: crypto.randomUUID(),
        userId: user.id,
        displayName: user.fullName,
        bio: '',
        specialty: 'Haircut & Grooming',
        experienceYears: 0,
        serviceArea: 'White Town',
        city: 'Puducherry',
        distanceKm: 1.5,
        baseLat: 11.9338,
        baseLng: 79.8350,
        serviceRadiusKm: 8,
        profilePhotoUrl: null,
        initials: 'NB',
        languages: ['English', 'Tamil'],
        verificationStatus: 'pending',
        rejectionReason: null,
        hygienePledgeVersion: null,
        hygienePledgeAcceptedAt: null,
        approvedBy: null,
        approvedAt: null,
        isOnline: false,
        isActive: true,
        commissionOverridePct: null,
        ratingAvg: 0,
        reviewCount: 0,
        completedJobsCount: 0
      };
      db.barbers.push(barberProfile);
    }
  }

  saveDb(db);
  sbSync.syncUserUpsert(user);
  if (barberProfile) sbSync.syncBarberUpsert(barberProfile);
  const token = issueUserToken(user, { mfaVerified: false });
  return {
    token,
    isNewUser,
    user: publicUserView(user),
    barberProfile
  };
}

async function exchangeSupabaseSession(body) {
  const accessToken = String(body.accessToken || '').trim();
  const roleRequested = body.role === 'barber' ? 'barber' : 'customer';
  if (!accessToken) throw httpError(400, 'Supabase accessToken is required.', 'TOKEN_REQUIRED');

  const supaUser = await sb.getAuthUserFromToken(accessToken);
  if (!supaUser || !supaUser.id) throw httpError(401, 'Unable to verify Supabase user.', 'UNAUTHORIZED');

  const db = loadDb();
  const now = new Date().toISOString();
  const email = supaUser.email ? String(supaUser.email).toLowerCase().trim() : null;
  const phone = supaUser.phone ? (supaUser.phone.startsWith('+') ? supaUser.phone : `+${supaUser.phone}`) : null;
  const metaName = supaUser.user_metadata?.full_name || supaUser.user_metadata?.name || body.fullName || null;

  let user = db.users.find((u) => u.id === supaUser.id)
    || (email ? db.users.find((u) => u.email === email && u.isActive) : null)
    || (phone ? db.users.find((u) => u.phone === phone && u.isActive) : null);

  let isNewUser = false;
  if (!user) {
    isNewUser = true;
    user = {
      id: supaUser.id,
      role: roleRequested,
      fullName: metaName || (email ? email.split('@')[0] : 'TrimGo Customer'),
      phone,
      email,
      phoneVerified: Boolean(supaUser.phone_confirmed_at),
      isActive: true,
      mfaEnabled: false,
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now
    };
    db.users.push(user);
  } else {
    if (user.role === 'admin') {
      throw httpError(403, 'Admin accounts must sign in with email, password, and 2FA.', 'ADMIN_EMAIL_OTP_BLOCKED');
    }
    if (email && !user.email) user.email = email;
    if (phone && !user.phone) user.phone = phone;
    if (supaUser.phone_confirmed_at) user.phoneVerified = true;
    user.lastLoginAt = now;
    user.updatedAt = now;
  }

  let barberProfile = null;
  if (user.role === 'barber') {
    barberProfile = getBarberByUserId(db, user.id);
    if (!barberProfile) {
      barberProfile = {
        id: crypto.randomUUID(),
        userId: user.id,
        displayName: user.fullName,
        bio: '',
        specialty: 'Haircut & Grooming',
        experienceYears: 0,
        serviceArea: 'White Town',
        city: 'Puducherry',
        distanceKm: 1.5,
        baseLat: 11.9338,
        baseLng: 79.8350,
        serviceRadiusKm: 8,
        profilePhotoUrl: null,
        initials: String(user.fullName || 'NB').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase(),
        languages: ['English', 'Tamil'],
        verificationStatus: 'pending',
        rejectionReason: null,
        hygienePledgeVersion: null,
        hygienePledgeAcceptedAt: null,
        approvedBy: null,
        approvedAt: null,
        isOnline: false,
        isActive: true,
        commissionOverridePct: null,
        ratingAvg: 0,
        reviewCount: 0,
        completedJobsCount: 0
      };
      db.barbers.push(barberProfile);
    }
  }

  saveDb(db);
  // Upsert exact row in public.users (auth.users already exists via Supabase Auth!)
  sbSync.syncUserUpsert(user);
  if (barberProfile) sbSync.syncBarberUpsert(barberProfile);

  const token = issueUserToken(user, { mfaVerified: false });
  return {
    token,
    isNewUser,
    authProvider: 'supabase_email_otp',
    supabaseUserId: supaUser.id,
    user: publicUserView(user),
    barberProfile
  };
}

function googleSignIn(body) {
  const db = loadDb();
  const email = String(body.email || 'arjun@pondy.local').toLowerCase().trim();
  const name = String(body.name || 'Arjun Narayanan').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw httpError(400, 'Invalid Google account email.', 'INVALID_EMAIL');
  }

  let user = db.users.find((u) => u.email === email && u.isActive);
  if (user && user.role === 'admin') {
    throw httpError(403, 'Admin accounts must use email, password, and 2FA.', 'ADMIN_GOOGLE_BLOCKED');
  }
  if (!user) {
    user = {
      id: crypto.randomUUID(),
      role: 'customer',
      fullName: name,
      phone: null,
      email,
      phoneVerified: false,
      isActive: true,
      mfaEnabled: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    db.users.push(user);
    saveDb(db);
  }
  sbSync.syncUserUpsert(user);
  const token = issueUserToken(user, { mfaVerified: false });
  return { token, user: publicUserView(user), provider: 'google' };
}

function adminLoginStep1(body) {
  const db = loadDb();
  const email = String(body.email || '').toLowerCase().trim();
  const password = String(body.password || '');
  const admin = db.users.find((u) => u.role === 'admin' && u.email === email && u.isActive);
  if (!admin || !verifyPassword(password, admin.passwordHash)) {
    throw httpError(401, 'Invalid admin email or password.', 'INVALID_CREDENTIALS');
  }
  const challengeToken = signToken({ sub: admin.id, role: 'admin', stage: 'mfa_pending' }, 300);
  return {
    mfaRequired: true,
    email: admin.email,
    challengeToken,
    // Surfaced only in local development so testers can verify real RFC 6238 TOTP
    ...(IS_DEV ? { devTotp: generateTotp(admin.totpSecret) } : {})
  };
}

function adminVerify2fa(body, challengeUser) {
  const db = loadDb();
  if (!challengeUser || challengeUser.stage !== 'mfa_pending' || challengeUser.role !== 'admin') {
    throw httpError(401, 'Valid admin login challenge token required.', 'MFA_CHALLENGE_REQUIRED');
  }
  const admin = db.users.find((u) => u.id === challengeUser.sub && u.role === 'admin' && u.isActive);
  if (!admin) throw httpError(401, 'Admin account not found.', 'UNAUTHORIZED');
  if (!verifyTotp(admin.totpSecret, body.code)) {
    throw httpError(401, 'Invalid 6-digit authenticator (TOTP) code.', 'INVALID_TOTP');
  }
  logAudit(db, {
    actorId: admin.id,
    action: 'admin_login_2fa_verified',
    targetTable: 'users',
    targetId: admin.id
  });
  saveDb(db);
  const token = issueUserToken(admin, { mfaVerified: true });
  return { token, user: publicUserView(admin), mfaVerified: true };
}

function updateProfile(authUser, body) {
  requireAuth(authUser);
  const db = loadDb();
  const u = db.users.find((x) => x.id === authUser.id);
  if (!u) throw httpError(404, 'User not found.');
  if (body.name && String(body.name).trim().length >= 2) {
    u.fullName = String(body.name).trim().slice(0, 120);
  }
  if (body.email !== undefined && body.email !== '') {
    const em = String(body.email).toLowerCase().trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) throw httpError(400, 'Invalid email format.');
    u.email = em;
  }
  u.updatedAt = new Date().toISOString();
  saveDb(db);
  sbSync.syncUserUpsert(u);
  return { user: publicUserView(u) };
}

function deleteAccount(authUser) {
  requireAuth(authUser);
  const db = loadDb();
  const hasActive = db.bookings.some(
    (b) =>
      (b.customerId === authUser.id || (authUser.barberId && b.barberId === authUser.barberId)) &&
      ACTIVE_BOOKING_STATUSES.has(b.status)
  );
  if (hasActive) {
    throw httpError(409, 'Cannot delete account while you have active bookings.', 'ACTIVE_BOOKING_EXISTS');
  }
  db.addresses = db.addresses.filter((a) => a.userId !== authUser.id);
  const u = db.users.find((x) => x.id === authUser.id);
  if (u) {
    u.fullName = 'Deleted User';
    u.phone = null;
    u.email = null;
    u.phoneVerified = false;
    u.isActive = false;
    u.deletedAt = new Date().toISOString();
  }
  const b = getBarberByUserId(db, authUser.id);
  if (b) {
    b.isOnline = false;
    b.isActive = false;
    b.displayName = 'Former Barber';
    b.bio = null;
  }
  saveDb(db);
  if (u) sbSync.syncUserUpsert(u);
  if (b) sbSync.syncBarberUpsert(b);
  return { deleted: true };
}

// =============================================================================
// Barbers & Slot Availability
// =============================================================================

function listVerifiedBarbers() {
  const db = loadDb();
  return {
    barbers: db.barbers
      .filter((b) => b.verificationStatus === 'approved' && b.isActive)
      .map(publicBarberView)
  };
}

function getBarberSlots(barberId, query) {
  const db = loadDb();
  const dateId = query.date || getUpcomingDates()[0].id;
  const durationMins = Math.min(240, Math.max(15, Number(query.durationMins) || 45));
  const barber = db.barbers.find((b) => b.id === barberId && b.verificationStatus === 'approved' && b.isActive);
  if (!barber) throw httpError(404, 'Verified barber not found.', 'BARBER_NOT_FOUND');

  const slots = TIME_SLOTS.map((s) => {
    const startIso = parseSlotToIso(dateId, s.label);
    const check = checkSlotAvailable(db, { barberId, startIso, durationMins });
    return {
      label: s.label,
      startIso,
      available: check.available,
      reason: check.available ? null : check.reason
    };
  });
  return { barberId, dateId, durationMins, slots };
}

// =============================================================================
// Bookings, State Machine, Reschedule, Cancel & Live Location
// =============================================================================

function listBookings(authUser) {
  requireAuth(authUser);
  const db = loadDb();
  let rows = db.bookings;
  if (authUser.role === 'customer') {
    rows = rows.filter((b) => b.customerId === authUser.id);
  } else if (authUser.role === 'barber') {
    rows = rows.filter((b) => b.barberId === authUser.barberId);
  }
  return { bookings: rows.map((b) => serializeBooking(db, b)) };
}

function getBooking(authUser, bookingId) {
  requireAuth(authUser);
  const db = loadDb();
  const b = db.bookings.find((x) => x.id === bookingId || x.bookingCode === bookingId);
  if (!b) throw httpError(404, 'Booking not found.');
  const allowed =
    authUser.role === 'admin' ||
    b.customerId === authUser.id ||
    (authUser.barberId && b.barberId === authUser.barberId);
  if (!allowed) throw httpError(403, 'Access denied to this booking.');
  return { booking: serializeBooking(db, b) };
}

function createBooking(authUser, body) {
  requireAuth(authUser);
  if (authUser.role !== 'customer' && authUser.role !== 'admin') {
    throw httpError(403, 'Only customers can create bookings.');
  }
  const db = loadDb();

  if (body.priceConfirmedByCustomer !== true) {
    throw httpError(400, 'Customer must review and confirm the full price before booking.', 'PRICE_NOT_CONFIRMED');
  }

  const barber = db.barbers.find((b) => b.id === body.barberId && b.verificationStatus === 'approved' && b.isActive);
  if (!barber) {
    throw httpError(400, 'Only verified and active barbers can be booked.', 'BARBER_UNVERIFIED');
  }

  const item =
    db.services.find((s) => s.id === body.itemId && s.isActive) ||
    db.packages.find((p) => p.id === body.itemId && p.isActive);
  if (!item) {
    throw httpError(400, 'Selected service or package was not found.', 'ITEM_NOT_FOUND');
  }

  const address =
    db.addresses.find((a) => a.id === body.addressId && a.userId === authUser.id) ||
    db.addresses.find((a) => a.id === body.addressId) ||
    db.addresses[0];
  if (!address) {
    throw httpError(400, 'Valid doorstep address is required.', 'ADDRESS_REQUIRED');
  }

  const dateId = body.dateId || getUpcomingDates()[0].id;
  const dateObj = getUpcomingDates().find((d) => d.id === dateId) || { id: dateId, label: dateId };
  const scheduledStart = parseSlotToIso(dateId, body.slot);
  const avail = checkSlotAvailable(db, {
    barberId: barber.id,
    startIso: scheduledStart,
    durationMins: item.durationMins
  });
  if (!avail.available) {
    throw httpError(409, avail.reason || 'Selected slot is unavailable (including travel buffer).', 'SLOT_CONFLICT');
  }

  const paymentMethod = ['upi', 'card', 'wallet', 'cash'].includes(body.paymentMethod) ? body.paymentMethod : 'upi';
  // Server-authoritative full pricing calculation
  const subtotalPaise = item.pricePaise;
  const hygieneKitFeePaise = db.platformSettings.hygieneKitFeePaise;
  const travelFeePaise = db.platformSettings.defaultTravelFeePaise;
  const taxPaise = Math.round(((subtotalPaise + hygieneKitFeePaise + travelFeePaise) * db.platformSettings.taxGstPct) / 100);
  const discountPaise = 0;
  const totalPaise = subtotalPaise + hygieneKitFeePaise + travelFeePaise + taxPaise - discountPaise;

  const seq = db.meta.bookingSeq++;
  const bookingCode = `TG-PY-${seq}`;
  const now = new Date().toISOString();

  const booking = {
    id: crypto.randomUUID(),
    bookingCode,
    customerId: authUser.id,
    barberId: barber.id,
    addressId: address.id,
    serviceAddressLabel: address.label,
    serviceAddressLine: address.line,
    serviceArea: address.area,
    serviceCity: address.city || 'Puducherry',
    serviceLat: address.lat || 11.9338,
    serviceLng: address.lng || 79.8350,
    dateId,
    dateLabel: dateObj.label,
    slotLabel: body.slot,
    scheduledStart,
    scheduledEnd: avail.scheduledEnd,
    serviceDurationMins: item.durationMins,
    travelBufferBeforeMins: db.platformSettings.defaultTravelBufferBeforeMins,
    travelBufferAfterMins: db.platformSettings.defaultTravelBufferAfterMins,
    blockedFrom: avail.blockedFrom,
    blockedUntil: avail.blockedUntil,
    items: [{ itemType: item.type, itemId: item.id, name: item.name, durationMins: item.durationMins, unitPricePaise: item.pricePaise, quantity: 1 }],
    subtotalPaise,
    hygieneKitFeePaise,
    travelFeePaise,
    discountPaise,
    taxPaise,
    totalPaise,
    priceConfirmedByCustomer: true,
    status: 'requested',
    paymentMethod,
    rescheduleCount: 0,
    etaMins: null,
    createdAt: now,
    updatedAt: now
  };
  db.bookings.unshift(booking);
  db.bookingStatusEvents.push({
    id: crypto.randomUUID(),
    bookingId: booking.id,
    fromStatus: null,
    toStatus: 'requested',
    changedBy: authUser.id,
    note: 'Booking created',
    createdAt: now
  });

  // Create initial payment record (pending until Razorpay verified or cash collected)
  const receiptSeq = db.meta.receiptSeq++;
  const payment = {
    id: crypto.randomUUID(),
    bookingId: booking.id,
    customerId: authUser.id,
    receiptNumber: `TG-INV-2026-${receiptSeq}`,
    method: paymentMethod,
    status: 'pending',
    amountPaise: totalPaise,
    currency: 'INR',
    razorpayOrderId: null,
    razorpayPaymentId: null,
    razorpaySignatureVerified: false,
    razorpayWebhookEventId: null,
    methodMeta: {},
    paidAt: null,
    createdAt: now,
    updatedAt: now
  };
  db.payments.unshift(payment);

  pushNotification(db, {
    userId: authUser.id,
    bookingId: booking.id,
    type: 'booking_requested',
    title: `Booking #${bookingCode} Requested`,
    body: `${barber.displayName} notified for ${item.name} (₹${Math.round(totalPaise / 100)}).`
  });
  pushNotification(db, {
    userId: barber.userId,
    bookingId: booking.id,
    type: 'barber_new_request',
    title: `New Job #${bookingCode}`,
    body: `${item.name} at ${address.area} · ${dateObj.label}, ${body.slot}.`
  });

  saveDb(db);
  sbSync.syncBookingUpsert(booking);
  sbSync.syncPaymentUpsert(payment);
  return { booking: serializeBooking(db, booking), payment };
}

function transitionBookingStatus(authUser, bookingId, body) {
  requireAuth(authUser);
  const db = loadDb();
  const b = db.bookings.find((x) => x.id === bookingId || x.bookingCode === bookingId);
  if (!b) throw httpError(404, 'Booking not found.');

  const isAssignedBarber = authUser.barberId && b.barberId === authUser.barberId;
  const isOwnerCustomer = b.customerId === authUser.id;
  if (authUser.role !== 'admin' && !isAssignedBarber && !isOwnerCustomer) {
    throw httpError(403, 'Not allowed to update this booking.');
  }

  const nextStatus = String(body.status || '');
  if (!ALLOWED_TRANSITIONS[b.status] || !ALLOWED_TRANSITIONS[b.status].includes(nextStatus)) {
    throw httpError(400, `Invalid status transition: ${b.status} -> ${nextStatus}`, 'INVALID_TRANSITION');
  }

  // Only barber/admin can accept, reject, start travel, start service, or complete
  if (['accepted', 'rejected', 'on_the_way', 'in_service', 'completed'].includes(nextStatus)) {
    if (authUser.role === 'customer' && !IS_DEV) {
      throw httpError(403, 'Only the assigned barber or admin can advance job status.');
    }
  }

  const prevStatus = b.status;
  const now = new Date().toISOString();
  b.status = nextStatus;
  b.updatedAt = now;
  if (nextStatus === 'on_the_way') b.etaMins = Number(body.etaMins) || 18;
  if (nextStatus === 'completed') {
    const barber = db.barbers.find((x) => x.id === b.barberId);
    if (barber) barber.completedJobsCount += 1;

    // Auto-create commission split
    const existing = db.commissions.find((c) => c.bookingId === b.id);
    if (!existing) {
      const pct = barber?.commissionOverridePct ?? db.platformSettings.defaultCommissionPct;
      const gross = Math.max(0, b.totalPaise - b.taxPaise);
      const commPaise = Math.round((gross * pct) / 100);
      db.commissions.unshift({
        id: crypto.randomUUID(),
        bookingId: b.id,
        barberId: b.barberId,
        grossAmountPaise: gross,
        travelFeePaise: b.travelFeePaise,
        commissionPct: pct,
        commissionPaise: commPaise,
        barberPayoutPaise: gross - commPaise,
        status: 'payable',
        createdAt: now
      });
    }
    const pay = db.payments.find((p) => p.bookingId === b.id);
    if (pay && pay.method === 'cash' && pay.status === 'pending') {
      pay.status = 'captured';
      pay.paidAt = now;
      pay.updatedAt = now;
    }
  }

  db.bookingStatusEvents.push({
    id: crypto.randomUUID(),
    bookingId: b.id,
    fromStatus: prevStatus,
    toStatus: nextStatus,
    changedBy: authUser.id,
    note: body.note || null,
    createdAt: now
  });

  pushNotification(db, {
    userId: b.customerId,
    bookingId: b.id,
    type: `booking_${nextStatus}`,
    title: `Booking #${b.bookingCode}: ${nextStatus.replace(/_/g, ' ').toUpperCase()}`,
    body: nextStatus === 'on_the_way' ? 'Your barber is en route with a sealed hygiene kit.' : `Status updated to ${nextStatus.replace(/_/g, ' ')}.`
  });

  saveDb(db);
  sbSync.syncBookingUpsert(b);
  return { booking: serializeBooking(db, b) };
}

function rescheduleBooking(authUser, bookingId, body) {
  requireAuth(authUser);
  const db = loadDb();
  const b = db.bookings.find((x) => x.id === bookingId || x.bookingCode === bookingId);
  if (!b) throw httpError(404, 'Booking not found.');
  if (authUser.role !== 'admin' && b.customerId !== authUser.id) {
    throw httpError(403, 'Only the booking customer or admin can reschedule.');
  }
  if (!['requested', 'accepted'].includes(b.status)) {
    throw httpError(400, `Cannot reschedule a booking in status "${b.status}".`);
  }
  if (b.rescheduleCount >= db.platformSettings.maxReschedulesPerBooking) {
    throw httpError(400, `Maximum reschedule limit (${db.platformSettings.maxReschedulesPerBooking}) reached.`);
  }
  const newDateId = body.dateId || b.dateId;
  const newStart = parseSlotToIso(newDateId, body.slot);
  const avail = checkSlotAvailable(db, {
    barberId: b.barberId,
    startIso: newStart,
    durationMins: b.serviceDurationMins,
    excludeBookingId: b.id
  });
  if (!avail.available) {
    throw httpError(409, avail.reason || 'New slot conflicts with another booking.', 'SLOT_CONFLICT');
  }
  const dateObj = getUpcomingDates().find((d) => d.id === newDateId) || { id: newDateId, label: newDateId };
  b.rescheduledFromStart = b.scheduledStart;
  b.dateId = newDateId;
  b.dateLabel = dateObj.label;
  b.slotLabel = body.slot;
  b.scheduledStart = newStart;
  b.scheduledEnd = avail.scheduledEnd;
  b.blockedFrom = avail.blockedFrom;
  b.blockedUntil = avail.blockedUntil;
  b.rescheduleCount += 1;
  b.updatedAt = new Date().toISOString();
  saveDb(db);
  sbSync.syncBookingUpsert(b);
  return { booking: serializeBooking(db, b) };
}

function cancelBooking(authUser, bookingId, body) {
  requireAuth(authUser);
  const db = loadDb();
  const b = db.bookings.find((x) => x.id === bookingId || x.bookingCode === bookingId);
  if (!b) throw httpError(404, 'Booking not found.');
  if (authUser.role !== 'admin' && b.customerId !== authUser.id && authUser.barberId !== b.barberId) {
    throw httpError(403, 'Not authorized to cancel this booking.');
  }
  if (!ACTIVE_BOOKING_STATUSES.has(b.status)) {
    throw httpError(400, `Booking is already in terminal state "${b.status}".`);
  }

  const prevStatus = b.status;
  const minsUntil = (new Date(b.scheduledStart).getTime() - Date.now()) / 60000;
  let refundPct = 100;
  if (prevStatus === 'on_the_way' || prevStatus === 'in_service') {
    refundPct = db.platformSettings.onTheWayCancelRefundPct;
  } else if (minsUntil < db.platformSettings.freeCancelWindowMins) {
    refundPct = db.platformSettings.lateCancelRefundPct;
  }
  // If barber cancels, customer always receives 100% refund
  if (authUser.barberId && b.barberId === authUser.barberId) refundPct = 100;

  const now = new Date().toISOString();
  b.status = 'cancelled';
  b.cancelledBy = authUser.id;
  b.cancelReason = String(body.reason || 'Cancelled by user');
  b.updatedAt = now;

  let refund = null;
  const payment = db.payments.find((p) => p.bookingId === b.id);
  if (payment && payment.status === 'captured' && refundPct > 0) {
    const refundAmountPaise = Math.round((payment.amountPaise * refundPct) / 100);
    refund = {
      id: crypto.randomUUID(),
      paymentId: payment.id,
      bookingId: b.id,
      requestedBy: authUser.id,
      amountPaise: refundAmountPaise,
      refundPct,
      reason: b.cancelReason,
      status: 'requested',
      createdAt: now
    };
    db.refunds.unshift(refund);
  }

  db.bookingStatusEvents.push({
    id: crypto.randomUUID(),
    bookingId: b.id,
    fromStatus: prevStatus,
    toStatus: 'cancelled',
    changedBy: authUser.id,
    note: b.cancelReason,
    createdAt: now
  });

  saveDb(db);
  sbSync.syncBookingUpsert(b);
  if (refund) sbSync.syncRefundUpsert(refund);
  return { booking: serializeBooking(db, b), refundPct, refund };
}

async function updateBookingLocation(authUser, bookingId, body) {
  requireRole(authUser, ['barber', 'admin']);
  const db = loadDb();
  const b = db.bookings.find((x) => x.id === bookingId || x.bookingCode === bookingId);
  if (!b) throw httpError(404, 'Booking not found.');
  if (authUser.role === 'barber' && b.barberId !== authUser.barberId) {
    throw httpError(403, 'Only the assigned barber can push live location.');
  }
  if (!['on_the_way', 'in_service'].includes(b.status)) {
    throw httpError(400, 'Location tracking is only allowed during on_the_way or in_service.', 'TRACKING_DISABLED');
  }
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (Number.isNaN(lat) || Number.isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw httpError(400, 'Invalid coordinates.');
  }
  const eta = await estimateEta(lat, lng, b.serviceLat, b.serviceLng);
  b.etaMins = eta.etaMins;
  const point = {
    id: crypto.randomUUID(),
    bookingId: b.id,
    barberId: b.barberId,
    lat,
    lng,
    heading: body.heading != null ? Number(body.heading) : null,
    etaMins: eta.etaMins,
    distanceKm: eta.distanceKm,
    source: eta.source,
    recordedAt: new Date().toISOString()
  };
  db.bookingLocations.unshift(point);
  saveDb(db);
  return { location: point };
}

function getBookingReceipt(authUser, bookingId) {
  requireAuth(authUser);
  const db = loadDb();
  const b = db.bookings.find((x) => x.id === bookingId || x.bookingCode === bookingId);
  if (!b) throw httpError(404, 'Booking not found.');
  const allowed = authUser.role === 'admin' || b.customerId === authUser.id || (authUser.barberId && b.barberId === authUser.barberId);
  if (!allowed) throw httpError(403, 'Access denied.');
  const payment = db.payments.find((p) => p.bookingId === b.id);
  const barber = db.barbers.find((x) => x.id === b.barberId);
  return {
    receiptNumber: payment?.receiptNumber,
    bookingCode: b.bookingCode,
    barberName: barber?.displayName,
    serviceName: b.items?.[0]?.name,
    addressLine: b.serviceAddressLine,
    scheduledStart: b.scheduledStart,
    subtotalPaise: b.subtotalPaise,
    hygieneKitFeePaise: b.hygieneKitFeePaise,
    travelFeePaise: b.travelFeePaise,
    discountPaise: b.discountPaise,
    taxPaise: b.taxPaise,
    totalPaise: b.totalPaise,
    paymentMethod: payment?.method || b.paymentMethod,
    paymentStatus: payment?.status || 'pending',
    signatureVerified: Boolean(payment?.razorpaySignatureVerified),
    paidAt: payment?.paidAt || null
  };
}

// =============================================================================
// Razorpay Payments & Webhook (strict server verification, NO card data!)
// =============================================================================

async function initRazorpayOrder(authUser, body) {
  requireAuth(authUser);
  if (body.methodMeta) assertNoCardSecrets(body.methodMeta);
  const db = loadDb();
  const b = db.bookings.find((x) => x.id === body.bookingId || x.bookingCode === body.bookingId);
  if (!b) throw httpError(404, 'Booking not found.');
  if (authUser.role !== 'admin' && b.customerId !== authUser.id) {
    throw httpError(403, 'Not authorized to pay for this booking.');
  }
  const payment = db.payments.find((p) => p.bookingId === b.id);
  if (!payment) throw httpError(404, 'Payment record missing.');

  const result = await createRazorpayOrder({
    amountPaise: payment.amountPaise,
    currency: 'INR',
    receipt: payment.receiptNumber,
    notes: { bookingCode: b.bookingCode }
  });
  payment.razorpayOrderId = result.order.id;
  payment.updatedAt = new Date().toISOString();
  saveDb(db);

  // In local dev mode, provide a signed test payment proof ONLY when mode === 'dev_mock'
  const devPayload =
    result.mode === 'dev_mock' && IS_DEV
      ? (() => {
          const fakePaymentId = `pay_dev_${crypto.randomBytes(6).toString('hex')}`;
          return {
            razorpayPaymentId: fakePaymentId,
            razorpaySignature: computeRazorpayPaymentSignature(
              result.order.id,
              fakePaymentId,
              RAZORPAY_KEY_SECRET
            )
          };
        })()
      : null;

  return {
    mode: result.mode,
    keyId: result.keyId,
    order: result.order,
    paymentId: payment.id,
    receiptNumber: payment.receiptNumber,
    ...(devPayload ? { devTestProof: devPayload } : {})
  };
}

function verifyRazorpayPayment(authUser, body) {
  requireAuth(authUser);
  if (body.methodMeta) assertNoCardSecrets(body.methodMeta);
  const db = loadDb();
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = body;
  const payment = db.payments.find((p) => p.razorpayOrderId === razorpayOrderId);
  if (!payment) throw httpError(404, 'Order not found.');
  if (authUser.role !== 'admin' && payment.customerId !== authUser.id) {
    throw httpError(403, 'Forbidden.');
  }

  const ok = verifyRazorpayPaymentSignature(
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
    RAZORPAY_KEY_SECRET
  );
  if (!ok) {
    payment.status = 'failed';
    payment.failureReason = 'Invalid Razorpay HMAC-SHA256 signature';
    payment.updatedAt = new Date().toISOString();
    saveDb(db);
    throw httpError(400, 'Payment signature verification failed.', 'INVALID_SIGNATURE');
  }

  payment.razorpayPaymentId = razorpayPaymentId;
  payment.razorpaySignatureVerified = true;
  payment.status = 'captured';
  payment.methodMeta = body.methodMeta || {};
  payment.paidAt = new Date().toISOString();
  payment.updatedAt = payment.paidAt;
  saveDb(db);
  sbSync.syncPaymentUpsert(payment);
  return { verified: true, payment };
}

function handleRazorpayWebhook(rawBody, signatureHeader) {
  const ok = verifyRazorpayWebhookSignature(rawBody, signatureHeader, RAZORPAY_WEBHOOK_SECRET);
  if (!ok) throw httpError(400, 'Invalid Razorpay webhook signature.', 'INVALID_WEBHOOK_SIGNATURE');
  const event = JSON.parse(rawBody.toString('utf8'));
  const eventId = event.id || event.payload?.payment?.entity?.id;
  const db = loadDb();
  if (eventId && db.payments.some((p) => p.razorpayWebhookEventId === eventId)) {
    return { ok: true, idempotentDuplicate: true };
  }
  const orderId = event.payload?.payment?.entity?.order_id;
  if (orderId) {
    const payment = db.payments.find((p) => p.razorpayOrderId === orderId);
    if (payment) {
      payment.razorpayWebhookEventId = eventId || null;
      if (event.event === 'payment.captured') {
        payment.status = 'captured';
        payment.razorpaySignatureVerified = true;
        payment.paidAt = payment.paidAt || new Date().toISOString();
      } else if (event.event === 'payment.failed') {
        payment.status = 'failed';
        payment.failureReason = event.payload?.payment?.entity?.error_description || 'Webhook failed';
      }
      payment.updatedAt = new Date().toISOString();
      saveDb(db);
    }
  }
  return { ok: true };
}

// =============================================================================
// Barber Onboarding (Encrypted ID Docs) & Earnings
// =============================================================================

function uploadBarberDocument(authUser, body) {
  requireRole(authUser, ['barber']);
  const db = loadDb();
  const barber = getBarberByUserId(db, authUser.id);
  if (!barber) throw httpError(404, 'Barber profile not found.');

  const docType = String(body.docType || 'aadhaar');
  if (!VALID_DOC_TYPES.has(docType)) throw httpError(400, 'Unsupported document type.');

  const contentBase64 = String(body.contentBase64 || '');
  if (!contentBase64) throw httpError(400, 'Document content is required.');
  const rawBuffer = Buffer.from(contentBase64, 'base64');
  if (rawBuffer.length > 10 * 1024 * 1024) throw httpError(413, 'Document exceeds 10 MB limit.');

  if (body.displayName && String(body.displayName).trim().length >= 2) {
    barber.displayName = String(body.displayName).trim().slice(0, 100);
  }
  if (body.acceptHygienePledge) {
    barber.hygienePledgeVersion = db.platformSettings.hygieneGuidelinesVersion;
    barber.hygienePledgeAcceptedAt = new Date().toISOString();
  }

  const encrypted = encryptBuffer(rawBuffer);
  const safeName = `${barber.id}_${docType}_${Date.now()}.enc`;
  const absPath = path.join(VAULT_DIR, safeName);
  fs.writeFileSync(absPath, encrypted.ciphertext);

  const last4Raw = String(body.docNumberLast4 || '').replace(/\D/g, '').slice(-4);
  const doc = {
    id: crypto.randomUUID(),
    barberId: barber.id,
    docType,
    storageBucket: 'verification-docs',
    storagePath: `${authUser.id}/${safeName}`,
    fileSha256: encrypted.sha256,
    mimeType: body.mimeType || 'image/jpeg',
    docNumberLast4: last4Raw.length === 4 ? last4Raw : null,
    isEncrypted: true,
    encryptionKeyRef: encrypted.keyRef,
    status: 'pending',
    createdAt: new Date().toISOString()
  };
  db.verificationDocuments = db.verificationDocuments.filter(
    (d) => !(d.barberId === barber.id && d.docType === docType)
  );
  db.verificationDocuments.unshift(doc);
  saveDb(db);
  sbSync.syncBarberUpsert(barber);
  sbSync.syncVerificationDocUpsert(doc);
  return { document: { ...doc, storagePath: undefined }, verificationStatus: barber.verificationStatus };
}

function toggleBarberOnline(authUser, body) {
  requireRole(authUser, ['barber']);
  const db = loadDb();
  const barber = getBarberByUserId(db, authUser.id);
  if (!barber) throw httpError(404, 'Barber profile not found.');
  const wantOnline = Boolean(body.isOnline);
  if (wantOnline && barber.verificationStatus !== 'approved') {
    throw httpError(403, 'Cannot go online until admin approves your ID verification.', 'NOT_APPROVED');
  }
  barber.isOnline = wantOnline;
  saveDb(db);
  sbSync.syncBarberUpdate(barber);
  return { isOnline: barber.isOnline, verificationStatus: barber.verificationStatus };
}

function getBarberEarnings(authUser) {
  requireRole(authUser, ['barber']);
  const db = loadDb();
  const rows = db.commissions.filter((c) => c.barberId === authUser.barberId);
  const totalPayoutPaise = rows.reduce((s, r) => s + r.barberPayoutPaise, 0);
  const totalCommissionPaise = rows.reduce((s, r) => s + r.commissionPaise, 0);
  return { totalPayoutPaise, totalCommissionPaise, jobs: rows };
}

// =============================================================================
// Consents, Notifications, Addresses, Complaints
// =============================================================================

function getConsents(authUser) {
  requireAuth(authUser);
  const db = loadDb();
  return { consents: db.userConsents.filter((c) => c.userId === authUser.id) };
}

function setConsent(authUser, body) {
  requireAuth(authUser);
  const db = loadDb();
  const consentType = String(body.consentType || '');
  if (!VALID_CONSENTS.has(consentType)) throw httpError(400, 'Invalid consent type.');
  const policyVersion = String(body.policyVersion || '2026-v1').slice(0, 32);
  const granted = Boolean(body.granted);
  const now = new Date().toISOString();

  let existing = db.userConsents.find(
    (c) => c.userId === authUser.id && c.consentType === consentType && c.policyVersion === policyVersion
  );
  if (existing) {
    existing.granted = granted;
    existing.grantedAt = granted ? now : existing.grantedAt;
    existing.revokedAt = granted ? null : now;
    existing.updatedAt = now;
  } else {
    existing = {
      id: crypto.randomUUID(),
      userId: authUser.id,
      consentType,
      policyVersion,
      granted,
      grantedAt: granted ? now : null,
      revokedAt: granted ? null : now,
      createdAt: now,
      updatedAt: now
    };
    db.userConsents.unshift(existing);
  }
  saveDb(db);
  sbSync.syncConsentUpsert(existing);
  return { consent: existing };
}

function markNotificationsRead(authUser) {
  requireAuth(authUser);
  const db = loadDb();
  for (const n of db.notifications) {
    if (n.userId === authUser.id || n.userId === null) {
      n.isRead = true;
      n.readAt = new Date().toISOString();
    }
  }
  saveDb(db);
  return { ok: true };
}

function createComplaint(authUser, body) {
  requireAuth(authUser);
  const db = loadDb();
  const subject = String(body.subject || '').trim();
  const description = String(body.description || '').trim();
  if (subject.length < 3 || description.length < 10) {
    throw httpError(400, 'Provide a clear subject and description (min 10 chars).');
  }
  const cmp = {
    id: crypto.randomUUID(),
    complaintCode: `TG-CMP-${crypto.randomBytes(4).toString('hex')}`,
    bookingId: body.bookingId || null,
    reporterId: authUser.id,
    category: body.category || 'other',
    severity: body.severity || 'medium',
    subject,
    description,
    status: 'open',
    createdAt: new Date().toISOString()
  };
  db.complaints.unshift(cmp);
  saveDb(db);
  sbSync.syncComplaintUpsert(cmp);
  return { complaint: cmp };
}

// =============================================================================
// Admin Endpoints (ALL require role='admin' AND mfaVerified=true!)
// =============================================================================

function adminOverview(authUser) {
  requireAdminMfa(authUser);
  const db = loadDb();
  const revenuePaise = db.payments
    .filter((p) => p.status === 'captured')
    .reduce((s, p) => s + p.amountPaise, 0);
  const commissionPaise = db.commissions.reduce((s, c) => s + c.commissionPaise, 0);
  return {
    usersCount: db.users.filter((u) => u.isActive).length,
    verifiedBarbersCount: db.barbers.filter((b) => b.verificationStatus === 'approved').length,
    pendingBarbersCount: db.barbers.filter((b) => b.verificationStatus === 'pending' || b.verificationStatus === 'under_review').length,
    bookingsCount: db.bookings.length,
    activeBookingsCount: db.bookings.filter((b) => ACTIVE_BOOKING_STATUSES.has(b.status)).length,
    openComplaintsCount: db.complaints.filter((c) => c.status === 'open').length,
    pendingRefundsCount: db.refunds.filter((r) => r.status === 'requested').length,
    revenuePaise,
    commissionPaise
  };
}

function adminListBarbers(authUser) {
  requireAdminMfa(authUser);
  const db = loadDb();
  return {
    barbers: db.barbers.map((b) => ({
      ...b,
      documents: db.verificationDocuments
        .filter((d) => d.barberId === b.id)
        .map((d) => ({ id: d.id, docType: d.docType, status: d.status, isEncrypted: d.isEncrypted, docNumberLast4: d.docNumberLast4 }))
    }))
  };
}

function adminReviewBarber(authUser, barberId, body) {
  requireAdminMfa(authUser);
  const db = loadDb();
  const barber = db.barbers.find((b) => b.id === barberId);
  if (!barber) throw httpError(404, 'Barber not found.');
  const status = String(body.status || '');
  if (!['approved', 'rejected', 'suspended', 'under_review'].includes(status)) {
    throw httpError(400, 'Invalid verification status.');
  }
  const prev = barber.verificationStatus;
  barber.verificationStatus = status;
  barber.rejectionReason = status === 'rejected' ? String(body.reason || 'Document rejected') : null;
  if (status === 'approved') {
    barber.approvedBy = authUser.id;
    barber.approvedAt = new Date().toISOString();
  } else {
    barber.isOnline = false;
  }
  logAudit(db, {
    actorId: authUser.id,
    action: `barber_${status}`,
    targetTable: 'barbers',
    targetId: barber.id,
    oldValues: { verificationStatus: prev },
    newValues: { verificationStatus: status, reason: barber.rejectionReason }
  });
  pushNotification(db, {
    userId: barber.userId,
    type: `verification_${status}`,
    title: `Verification ${status.toUpperCase()}`,
    body: status === 'approved' ? 'You can now go online and accept bookings in Puducherry!' : barber.rejectionReason || 'Status updated by admin.'
  });
  saveDb(db);
  sbSync.syncBarberUpdate(barber);
  return { barber };
}

function adminUpdateSettings(authUser, body) {
  requireAdminMfa(authUser);
  const db = loadDb();
  const old = { ...db.platformSettings };
  const allowedKeys = [
    'defaultCommissionPct', 'defaultTravelFeePaise', 'hygieneKitFeePaise',
    'taxGstPct', 'defaultTravelBufferBeforeMins', 'defaultTravelBufferAfterMins',
    'freeCancelWindowMins', 'lateCancelRefundPct', 'onTheWayCancelRefundPct',
    'maxReschedulesPerBooking', 'minRescheduleNoticeMins'
  ];
  for (const k of allowedKeys) {
    if (body[k] !== undefined && Number.isFinite(Number(body[k]))) {
      db.platformSettings[k] = Number(body[k]);
    }
  }
  db.platformSettings.updatedAt = new Date().toISOString();
  logAudit(db, {
    actorId: authUser.id,
    action: 'platform_settings_updated',
    targetTable: 'platform_settings',
    targetId: '1',
    oldValues: old,
    newValues: db.platformSettings
  });
  saveDb(db);
  sbSync.syncSettingsUpdate(db.platformSettings);
  return { settings: db.platformSettings };
}

function adminGetReports(authUser) {
  requireAdminMfa(authUser);
  const db = loadDb();
  return {
    overview: adminOverview(authUser),
    users: db.users.map(publicUserView),
    bookings: db.bookings.map((b) => serializeBooking(db, b)),
    payments: db.payments,
    refunds: db.refunds,
    commissions: db.commissions,
    complaints: db.complaints,
    settings: db.platformSettings,
    auditLogs: db.adminAuditLogs.slice(0, 100)
  };
}

function adminProcessRefund(authUser, refundId, body) {
  requireAdminMfa(authUser);
  const db = loadDb();
  const r = db.refunds.find((x) => x.id === refundId);
  if (!r) throw httpError(404, 'Refund request not found.');
  const status = body.status === 'rejected' ? 'rejected' : 'processed';
  r.status = status;
  r.approvedBy = authUser.id;
  r.processedAt = new Date().toISOString();
  if (status === 'processed') {
    const pay = db.payments.find((p) => p.id === r.paymentId);
    if (pay) {
      pay.status = r.amountPaise >= pay.amountPaise ? 'refunded' : 'partially_refunded';
      pay.updatedAt = r.processedAt;
    }
  }
  logAudit(db, {
    actorId: authUser.id,
    action: `refund_${status}`,
    targetTable: 'refunds',
    targetId: r.id,
    newValues: { status, amountPaise: r.amountPaise }
  });
  saveDb(db);
  return { refund: r };
}

function adminResolveComplaint(authUser, complaintId, body) {
  requireAdminMfa(authUser);
  const db = loadDb();
  const c = db.complaints.find((x) => x.id === complaintId);
  if (!c) throw httpError(404, 'Complaint not found.');
  const status = ['investigating', 'resolved', 'dismissed'].includes(body.status) ? body.status : 'resolved';
  c.status = status;
  c.assignedTo = authUser.id;
  c.resolutionNote = String(body.resolutionNote || 'Reviewed by TrimGo Admin');
  if (status === 'resolved' || status === 'dismissed') c.resolvedAt = new Date().toISOString();
  logAudit(db, {
    actorId: authUser.id,
    action: `complaint_${status}`,
    targetTable: 'complaints',
    targetId: c.id,
    newValues: { status, resolutionNote: c.resolutionNote }
  });
  saveDb(db);
  return { complaint: c };
}

function adminMarkCommissionPaid(authUser, commissionId, body) {
  requireAdminMfa(authUser);
  const db = loadDb();
  const comm = db.commissions.find((x) => x.id === commissionId);
  if (!comm) throw httpError(404, 'Commission record not found.');
  comm.status = 'paid';
  comm.payoutReference = String(body.payoutReference || `PAYOUT-${Date.now()}`);
  comm.paidAt = new Date().toISOString();
  logAudit(db, {
    actorId: authUser.id,
    action: 'commission_paid',
    targetTable: 'commissions',
    targetId: comm.id,
    newValues: { payoutReference: comm.payoutReference, barberPayoutPaise: comm.barberPayoutPaise }
  });
  saveDb(db);
  return { commission: comm };
}

function adminToggleUserActive(authUser, userId, body) {
  requireAdminMfa(authUser);
  const db = loadDb();
  const u = db.users.find((x) => x.id === userId);
  if (!u) throw httpError(404, 'User not found.');
  if (u.id === authUser.id) throw httpError(400, 'Cannot deactivate your own admin session.');
  u.isActive = Boolean(body.isActive);
  u.updatedAt = new Date().toISOString();
  logAudit(db, {
    actorId: authUser.id,
    action: u.isActive ? 'user_activated' : 'user_suspended',
    targetTable: 'users',
    targetId: u.id
  });
  saveDb(db);
  return { user: publicUserView(u) };
}

// =============================================================================
// AI Grooming & Booking Assistant Chatbot (Gemini/OpenAI + Local Live Grounding)
// =============================================================================

function hasActiveFacePhotoConsent(db, userId) {
  if (!userId) return false;
  const latest = db.userConsents
    .filter((c) => c.userId === userId && c.consentType === 'face_photo_analysis')
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))[0];
  return Boolean(latest && latest.granted);
}

async function aiChat(authUser, body) {
  const db = loadDb();
  const userMessage = String(body.message || '').trim();
  const hasPhoto = Boolean(body.photoAttached);
  const history = Array.isArray(body.history) ? body.history : [];

  if (!userMessage && !hasPhoto) {
    throw httpError(400, 'Please enter a message for TrimGo AI.');
  }

  const lower = userMessage.toLowerCase();
  const verifiedBarbers = db.barbers
    .filter((b) => b.verificationStatus === 'approved' && b.isActive)
    .map(publicBarberView);
  const activeServices = db.services.filter((s) => s.isActive);
  const activePackages = db.packages.filter((p) => p.isActive);
  const travelFee = Math.round(db.platformSettings.defaultTravelFeePaise / 100);
  const faceConsentGranted = hasActiveFacePhotoConsent(db, authUser?.id);

  // Strict privacy rule: ALWAYS require explicit consent before analyzing face photos!
  const asksFacePhoto =
    hasPhoto ||
    /\b(face|selfies?|photos?|pictures?|camera|upload|face shape|analyze my|analyse my)\b/.test(lower);

  if (asksFacePhoto && !faceConsentGranted) {
    return {
      provider: 'trimgo_guardrail',
      model: 'privacy-consent-gate',
      needsConsent: true,
      faceConsentGranted: false,
      reply: authUser
        ? 'Before I analyze your face photo to suggest hairstyles or beard cuts, TrimGo requires your explicit consent. Your photo is used only for styling guidance and is never stored without permission. Would you like to allow face photo analysis?'
        : 'Before analyzing a face photo for personalized style recommendations, please sign in so we can record your explicit privacy consent (`face_photo_analysis`). Meanwhile, tell me your hair type (straight, wavy, curly, thin) or preferred style and I can recommend the best cut!',
      actions: authUser
        ? [
            { type: 'consent', label: 'Allow Face Photo Analysis', granted: true },
            { type: 'consent', label: 'Decline', granted: false }
          ]
        : [
            { type: 'navigate', label: 'Sign In', url: '/' },
            { type: 'prompt', label: 'Recommend by hair type', text: 'Recommend a haircut for wavy medium hair' }
          ]
    };
  }

  if (hasPhoto && faceConsentGranted) {
    return {
      provider: 'trimgo_ai',
      model: 'trimgo-style-concierge-v1',
      faceConsentGranted: true,
      reply:
        'Thanks for granting consent! Based on classic facial balance principles (note: live vision analysis connects automatically when GEMINI_API_KEY is configured):\n• Oval / balanced face: Executive Haircut (₹499) with a clean taper fade keeps sharp symmetry.\n• Square jawline: Textured crop + trimmed boxed beard balances width.\n• Round face: Slight volume on top with a tight low-fade lengthens the profile.\nAll visits include a sealed single-use hygiene kit.',
      actions: [
        { type: 'select_item', label: 'Book Executive Haircut (₹499)', itemId: '11111111-1111-4111-8111-111111111102' },
        { type: 'select_item', label: 'Essential Combo (₹799)', itemId: '22222222-2222-4222-8222-222222222201' }
      ]
    };
  }

  // Build grounded live context for external Gemini / OpenAI model when configured
  const serviceSummary = activeServices
    .map((s) => `${s.name}: ₹${Math.round(s.pricePaise / 100)} (${s.durationMins}m)`)
    .join('; ');
  const pkgSummary = activePackages
    .map((p) => `${p.name}: ₹${Math.round(p.pricePaise / 100)} (${p.durationMins}m)`)
    .join('; ');
  const barberSummary = verifiedBarbers
    .map((b) => `${b.name} (${b.area}, ${b.specialty}, ${b.rating}★, ${b.online ? 'Online' : 'Offline'})`)
    .join('; ');
  const activeBooking = authUser
    ? db.bookings.find((b) => b.customerId === authUser.id && ACTIVE_BOOKING_STATUSES.has(b.status))
    : null;

  const systemPrompt = [
    'You are TrimGo AI, a concise, friendly luxury grooming & booking assistant for TrimGo in Puducherry, India.',
    'Rules: Only mention verified barbers listed below. Never claim to store card data. Never analyze face photos without explicit user consent. Keep replies under 110 words with clean bullet points.',
    `Flat doorstep travel fee: ₹${travelFee}. Free single-use hygiene kit included.`,
    `Cancel policy: Free >= ${db.platformSettings.freeCancelWindowMins} mins prior, ${db.platformSettings.lateCancelRefundPct}% late refund, ${db.platformSettings.onTheWayCancelRefundPct}% once barber is on the way. Max ${db.platformSettings.maxReschedulesPerBooking} reschedules.`,
    `Services: ${serviceSummary}`,
    `Packages: ${pkgSummary}`,
    `Verified Barbers: ${barberSummary}`,
    activeBooking ? `User Active Booking: #${activeBooking.bookingCode}, status=${activeBooking.status}, slot=${activeBooking.dateLabel} ${activeBooking.slotLabel}, total=₹${Math.round(activeBooking.totalPaise / 100)}` : 'User Active Booking: none'
  ].join('\n');

  const external = await callExternalAiModel({
    messages: [...history, { role: 'user', text: userMessage }],
    systemPrompt
  });
  if (external) {
    return {
      provider: external.provider,
      model: external.model,
      faceConsentGranted,
      reply: external.reply,
      actions: [
        { type: 'scroll_booking', label: 'Go to Booking Workbench' }
      ]
    };
  }

  // Zero-dependency intelligent local TrimGo AI Concierge fallback
  if (/\b(prices?|costs?|services?|menus?|rates?|packages?|combos?|how much|charges?)\b/.test(lower)) {
    const lines = [
      ...activeServices.map((s) => `• ${s.name} — ₹${Math.round(s.pricePaise / 100)} (${s.durationMins} mins)`),
      ...activePackages.map((p) => `• ${p.name} — ₹${Math.round(p.pricePaise / 100)} (${p.durationMins} mins · Combo Save!)`)
    ];
    return {
      provider: 'trimgo_local_ai',
      model: 'trimgo-concierge-v1',
      faceConsentGranted,
      reply: `Here is TrimGo's full upfront Puducherry menu (+ ₹${travelFee} flat doorstep travel, free single-use hygiene kit):\n${lines.join('\n')}`,
      actions: [
        { type: 'select_item', label: 'Select Executive Haircut', itemId: '11111111-1111-4111-8111-111111111102' },
        { type: 'select_item', label: 'Select Essential Combo', itemId: '22222222-2222-4222-8222-222222222201' }
      ]
    };
  }

  if (/\b(barbers?|stylists?|who|verified|available|online|karthik|vignesh|prakash)\b/.test(lower)) {
    const lines = verifiedBarbers.map(
      (b) => `• ${b.name} (${b.rating.toFixed(1)}★) — ${b.specialty} · ${b.area}`
    );
    return {
      provider: 'trimgo_local_ai',
      model: 'trimgo-concierge-v1',
      faceConsentGranted,
      reply: `Only admin-approved, ID-verified barbers appear on TrimGo. Currently available in Puducherry:\n${lines.join('\n')}`,
      actions: verifiedBarbers.slice(0, 3).map((b) => ({
        type: 'select_barber',
        label: `Choose ${b.name.split(' ')[0]}`,
        barberId: b.id
      }))
    };
  }

  if (/\b(slots?|times?|when|today|tomorrow|free|schedules?|book)\b/.test(lower)) {
    const today = getUpcomingDates()[0].id;
    const targetBarber = verifiedBarbers.find((b) => lower.includes(b.name.split(' ')[0].toLowerCase())) || verifiedBarbers[0];
    const avail = getBarberSlots(targetBarber.id, { date: today, durationMins: 45 });
    const freeSlots = avail.slots.filter((s) => s.available).map((s) => s.label);
    return {
      provider: 'trimgo_local_ai',
      model: 'trimgo-concierge-v1',
      faceConsentGranted,
      reply: `Open slots today for ${targetBarber.name} (includes ±${db.platformSettings.defaultTravelBufferBeforeMins}m travel buffer so you're never double-booked):\n${freeSlots.length ? freeSlots.join(' · ') : 'No open slots left today.'}`,
      actions: [
        { type: 'select_barber', label: `Book ${targetBarber.name.split(' ')[0]}`, barberId: targetBarber.id },
        { type: 'scroll_booking', label: 'Pick Date & Slot' }
      ]
    };
  }

  if (/\b(track|status|bookings?|orders?|where|eta|my haircut)\b/.test(lower)) {
    if (!authUser) {
      return {
        provider: 'trimgo_local_ai',
        model: 'trimgo-concierge-v1',
        faceConsentGranted,
        reply: 'Sign in with your mobile OTP or Google account to track your active booking and live barber ETA.',
        actions: [{ type: 'navigate', label: 'Go to Login', url: '/' }]
      };
    }
    if (!activeBooking) {
      return {
        provider: 'trimgo_local_ai',
        model: 'trimgo-concierge-v1',
        faceConsentGranted,
        reply: `You don't have an active booking right now, ${authUser.record.fullName}. Would you like to schedule one at your doorstep in Puducherry?`,
        actions: [{ type: 'scroll_booking', label: 'Book a Barber Now' }]
      };
    }
    const sb = serializeBooking(db, activeBooking);
    return {
      provider: 'trimgo_local_ai',
      model: 'trimgo-concierge-v1',
      faceConsentGranted,
      reply: `Active booking #${sb.code}:\n• Service: ${sb.itemName} with ${sb.barberName}\n• Slot: ${sb.dateLabel}, ${sb.slot} (${sb.area})\n• Status: ${sb.status.replace(/_/g, ' ').toUpperCase()}\n• Total: ₹${Math.round(sb.totalPaise / 100)} (${sb.paymentStatus})`,
      actions: [{ type: 'scroll_tracker', label: 'View Live Tracker' }]
    };
  }

  if (/\b(cancel|cancels|refunds?|reschedules?|polic(y|ies)|money back)\b/.test(lower)) {
    return {
      provider: 'trimgo_local_ai',
      model: 'trimgo-concierge-v1',
      faceConsentGranted,
      reply: `TrimGo Cancellation & Refund Policy:\n• ≥ ${db.platformSettings.freeCancelWindowMins / 60} hours before slot: 100% refund\n• Late cancel (< 2 hrs): ${db.platformSettings.lateCancelRefundPct}% refund\n• Barber already on the way: ${db.platformSettings.onTheWayCancelRefundPct}% refund\n• Reschedule: Free up to ${db.platformSettings.maxReschedulesPerBooking} times (≥ ${db.platformSettings.minRescheduleNoticeMins}m notice)\n• Online payments are verified server-side via Razorpay; card numbers/CVV are never stored.`,
      actions: [{ type: 'scroll_booking', label: 'Manage Booking' }]
    };
  }

  if (/\b(styles?|recommends?|suggests?|hair|haircuts?|beards?|fades?|cuts?|wavy|curly|thin|straight)\b/.test(lower)) {
    return {
      provider: 'trimgo_local_ai',
      model: 'trimgo-concierge-v1',
      faceConsentGranted,
      reply: 'Great picks for Puducherry weather:\n• Sharp office/event look: Executive Haircut (₹499) with a low taper fade — low upkeep in humidity.\n• Beard balance: Beard Trim (₹249) with cheek & neckline shaping.\n• Full refresh: Essential Grooming Combo (₹799 — Haircut + Beard + Hot-Towel Shave, save ₹148).\nWant personalized face-shape guidance? Tap "Face Photo Check" (requires your consent first).',
      actions: [
        { type: 'select_item', label: 'Executive Haircut (₹499)', itemId: '11111111-1111-4111-8111-111111111102' },
        { type: 'select_item', label: 'Essential Combo (₹799)', itemId: '22222222-2222-4222-8222-222222222201' },
        { type: 'prompt', label: 'Face Photo Check', text: 'Analyze my face photo for a haircut' }
      ]
    };
  }

  if (/\b(login|otp|admin|2fa|barber signup|kyc|security|card|encrypt|privacy)\b/.test(lower)) {
    return {
      provider: 'trimgo_local_ai',
      model: 'trimgo-concierge-v1',
      faceConsentGranted,
      reply: 'TrimGo Security Highlights:\n• Customers: +91 Phone OTP (5-min expiry, 30s resend, max 5 tries) or Google.\n• Barbers: Phone OTP + AES-256-GCM encrypted ID docs + admin approval required.\n• Admins: Invite-only email + scrypt password + RFC 6238 TOTP 2FA.\n• Payments: Server-side Razorpay HMAC verification, zero card storage.',
      actions: [{ type: 'navigate', label: 'Open Login Portal', url: '/' }]
    };
  }

  return {
    provider: 'trimgo_local_ai',
    model: 'trimgo-concierge-v1',
    faceConsentGranted,
    reply: `Hi${authUser ? ` ${authUser.record.fullName.split(' ')[0]}` : ''}! I'm TrimGo AI — your Puducherry grooming & booking concierge. Ask me about services & prices, verified barbers, free slots today, haircut suggestions, tracking your booking, or refund policies!`,
    actions: [
      { type: 'prompt', label: 'Services & Prices', text: 'What services and prices do you offer?' },
      { type: 'prompt', label: 'Verified Barbers', text: 'Which verified barbers are available?' },
      { type: 'prompt', label: 'Free Slots Today', text: 'What slots are free today?' },
      { type: 'prompt', label: 'Style Advice', text: 'Recommend a haircut for Puducherry weather' }
    ]
  };
}

module.exports = {
  httpError,
  getHealth,
  getBootstrap,
  registerWithPassword,
  loginWithPassword,
  sendOtp,
  verifyOtp,
  exchangeSupabaseSession,
  googleSignIn,
  adminLoginStep1,
  adminVerify2fa,
  updateProfile,
  deleteAccount,
  listVerifiedBarbers,
  getBarberSlots,
  listBookings,
  getBooking,
  createBooking,
  transitionBookingStatus,
  rescheduleBooking,
  cancelBooking,
  updateBookingLocation,
  getBookingReceipt,
  initRazorpayOrder,
  verifyRazorpayPayment,
  handleRazorpayWebhook,
  uploadBarberDocument,
  toggleBarberOnline,
  getBarberEarnings,
  getConsents,
  setConsent,
  requireFacePhotoConsent,
  markNotificationsRead,
  createComplaint,
  adminOverview,
  adminListBarbers,
  adminReviewBarber,
  adminUpdateSettings,
  adminGetReports,
  adminProcessRefund,
  adminResolveComplaint,
  adminMarkCommissionPaid,
  adminToggleUserActive,
  aiChat
};
