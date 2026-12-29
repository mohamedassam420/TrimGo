const crypto = require('crypto');

const SESSION_SECRET = process.env.TRIMGO_SESSION_SECRET || 'trimgo-local-dev-session-secret-change-in-prod-2026';
const OTP_SECRET = process.env.TRIMGO_OTP_SECRET || 'trimgo-local-dev-otp-secret-change-in-prod-2026';
const DOC_KEY_RAW = process.env.TRIMGO_DOC_ENCRYPTION_KEY || 'trimgo-local-dev-doc-encryption-key-2026';

// Derive a stable 32-byte key for AES-256-GCM document encryption
const DOC_KEY = /^[0-9a-fA-F]{64}$/.test(DOC_KEY_RAW)
  ? Buffer.from(DOC_KEY_RAW, 'hex')
  : crypto.createHash('sha256').update(DOC_KEY_RAW).digest();

const FORBIDDEN_CARD_KEYS = new Set([
  'card_number', 'cardnumber', 'pan', 'number',
  'cvv', 'cvc', 'cvv2', 'pin',
  'expiry', 'exp_month', 'exp_year', 'expmonth', 'expyear', 'track_data', 'magnetic_stripe'
]);

function base64UrlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

// --- Password hashing (scrypt) ---
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return safeEqual(derived, keyHex);
}

// --- OTP HMAC hashing ---
function hashOtp(phone, purpose, otpCode) {
  return crypto
    .createHmac('sha256', OTP_SECRET)
    .update(`${phone}:${purpose}:${otpCode}`)
    .digest('hex');
}

function generateOtpCode(digits = 6) {
  const min = Math.pow(10, digits - 1);
  const max = Math.pow(10, digits);
  return String(crypto.randomInt(min, max));
}

// --- HS256 Session Token (JWT compatible format) ---
function signToken(payload, expiresInSeconds = 3600) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify({ ...payload, iat: now, exp: now + expiresInSeconds }));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', SESSION_SECRET).update(`${header}.${body}`).digest()
  );
  return `${header}.${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = base64UrlEncode(
    crypto.createHmac('sha256', SESSION_SECRET).update(`${header}.${body}`).digest()
  );
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(base64UrlDecode(body).toString('utf8'));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

// --- AES-256-GCM encryption for barber ID documents ---
function encryptBuffer(buffer) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', DOC_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: Buffer.concat([iv, tag, encrypted]),
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    keyRef: 'aes-256-gcm:env:v1'
  };
}

function decryptBuffer(packed) {
  const iv = packed.subarray(0, 12);
  const tag = packed.subarray(12, 28);
  const data = packed.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', DOC_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

// --- Razorpay HMAC-SHA256 verification ---
function computeRazorpayPaymentSignature(orderId, paymentId, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

function verifyRazorpayPaymentSignature(orderId, paymentId, signature, secret) {
  if (!orderId || !paymentId || !signature || !secret) return false;
  const expected = computeRazorpayPaymentSignature(orderId, paymentId, secret);
  return safeEqual(expected, signature);
}

function verifyRazorpayWebhookSignature(rawBody, signature, webhookSecret) {
  if (!rawBody || !signature || !webhookSecret) return false;
  const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  return safeEqual(expected, signature);
}

// --- RFC 6238 TOTP (Admin 2FA) ---
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    const val = BASE32_ALPHABET.indexOf(ch);
    if (val >= 0) bits += val.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function generateTotp(secretBase32, timestampMs = Date.now(), stepSeconds = 30, digits = 6) {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % Math.pow(10, digits)).padStart(digits, '0');
}

function verifyTotp(secretBase32, code, windowSteps = 1) {
  const clean = String(code || '').trim();
  if (!/^\d{6}$/.test(clean)) return false;
  const now = Date.now();
  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const expected = generateTotp(secretBase32, now + offset * 30000);
    if (safeEqual(expected, clean)) return true;
  }
  return false;
}

// --- Deep recursive check to block storing card secrets anywhere in JSON metadata ---
function assertNoCardSecrets(obj, pathPrefix = 'method_meta') {
  if (obj === null || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => assertNoCardSecrets(v, `${pathPrefix}[${i}]`));
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_CARD_KEYS.has(k.toLowerCase())) {
      const err = new Error(`Forbidden payment secret field rejected: ${pathPrefix}.${k}`);
      err.status = 400;
      throw err;
    }
    assertNoCardSecrets(v, `${pathPrefix}.${k}`);
  }
}

module.exports = {
  safeEqual,
  hashPassword,
  verifyPassword,
  hashOtp,
  generateOtpCode,
  signToken,
  verifyToken,
  encryptBuffer,
  decryptBuffer,
  computeRazorpayPaymentSignature,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  generateTotp,
  verifyTotp,
  assertNoCardSecrets
};
