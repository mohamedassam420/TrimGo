const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { resetDbForTests, VAULT_DIR } = require('./store');
const { generateTotp, verifyToken, computeRazorpayPaymentSignature, decryptBuffer } = require('./crypto');
const { RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET } = require('./adapters');
const svc = require('./service');
const crypto = require('crypto');

function authCtxFromToken(token) {
  const p = verifyToken(token);
  const { loadDb } = require('./store');
  const db = loadDb();
  const record = db.users.find((u) => u.id === p.sub);
  const barber = record?.role === 'barber' ? db.barbers.find((b) => b.userId === record.id) : null;
  return { id: record.id, role: record.role, mfaVerified: Boolean(p.mfaVerified), barberId: barber?.id || null, record };
}

function expectThrows(fn, expectedStatus, label) {
  let threw = false;
  try {
    fn();
  } catch (err) {
    threw = true;
    assert.strictEqual(err.status, expectedStatus, `${label}: expected ${expectedStatus}, got ${err.status} (${err.message})`);
  }
  assert.ok(threw, `${label}: expected throw with status ${expectedStatus}`);
}

async function run() {
  resetDbForTests();
  console.log('1. Testing health & verified-barbers-only visibility...');
  const h = svc.getHealth();
  assert.strictEqual(h.ok, true);
  assert.strictEqual(h.verifiedBarbers, 3);
  const pub = svc.listVerifiedBarbers();
  assert.strictEqual(pub.barbers.length, 3);
  assert.ok(!pub.barbers.some((b) => b.name === 'Senthil Kumar'), 'Pending barber must stay hidden');
  assert.ok(!('commissionOverridePct' in pub.barbers[0]), 'Private fields must not leak');

  console.log('2. Testing OTP cooldown, wrong attempts & verification...');
  const otpRes = svc.sendOtp({ phone: '9842311045' });
  assert.ok(/^\d{6}$/.test(otpRes.devOtp));
  expectThrows(() => svc.sendOtp({ phone: '9842311045' }), 429, 'OTP resend cooldown');
  expectThrows(() => svc.verifyOtp({ phone: '9842311045', otp: '000000' }), 400, 'Wrong OTP');
  const loginRes = svc.verifyOtp({ phone: '9842311045', otp: otpRes.devOtp, role: 'customer' });
  const customer = authCtxFromToken(loginRes.token);
  assert.strictEqual(customer.role, 'customer');

  console.log('3. Testing upfront price confirmation & unverified barber rejection...');
  const dateId = svc.getBootstrap(customer).dates[0].id;
  expectThrows(() => svc.createBooking(customer, {
    itemId: '11111111-1111-4111-8111-111111111102',
    barberId: 'eeeeeeee-0000-4000-8000-000000000001',
    dateId, slot: '4:30 PM', paymentMethod: 'upi', priceConfirmedByCustomer: false
  }), 400, 'Require price confirmation');
  expectThrows(() => svc.createBooking(customer, {
    itemId: '11111111-1111-4111-8111-111111111102',
    barberId: 'eeeeeeee-0000-4000-8000-000000000004', // pending Senthil
    dateId, slot: '4:30 PM', paymentMethod: 'upi', priceConfirmedByCustomer: true
  }), 400, 'Reject unverified barber');

  console.log('4. Testing booking creation + GiST-style travel buffer double-booking lock...');
  const b1 = svc.createBooking(customer, {
    itemId: '11111111-1111-4111-8111-111111111102', // 45 mins ₹499
    barberId: 'eeeeeeee-0000-4000-8000-000000000001',
    dateId, slot: '4:30 PM', paymentMethod: 'upi', priceConfirmedByCustomer: true
  });
  assert.strictEqual(b1.booking.totalPaise, 54800, '₹499 + ₹49 travel = ₹548');
  // 5:15 PM overlaps because 4:30 + 45m = 5:15 + 15m after-buffer = 5:30!
  expectThrows(() => svc.createBooking(customer, {
    itemId: '11111111-1111-4111-8111-111111111101',
    barberId: 'eeeeeeee-0000-4000-8000-000000000001',
    dateId, slot: '5:15 PM', paymentMethod: 'upi', priceConfirmedByCustomer: true
  }), 409, 'Travel-buffer overlap lock');

  console.log('5. Testing Razorpay server verification, webhook HMAC & card secret blocker...');
  let cardBlocked = false;
  try {
    await svc.initRazorpayOrder(customer, { bookingId: b1.booking.id, methodMeta: { card_number: '4111' } });
  } catch (e) {
    cardBlocked = e.status === 400;
  }
  assert.ok(cardBlocked, 'Card secrets must be rejected');

  const orderRes = await svc.initRazorpayOrder(customer, { bookingId: b1.booking.id, methodMeta: { channel: 'upi' } });
  expectThrows(() => svc.verifyRazorpayPayment(customer, {
    razorpayOrderId: orderRes.order.id, razorpayPaymentId: 'pay_fake', razorpaySignature: 'bad'
  }), 400, 'Invalid Razorpay signature');
  const payOk = svc.verifyRazorpayPayment(customer, {
    razorpayOrderId: orderRes.order.id,
    razorpayPaymentId: orderRes.devTestProof.razorpayPaymentId,
    razorpaySignature: orderRes.devTestProof.razorpaySignature
  });
  assert.strictEqual(payOk.verified, true);
  assert.strictEqual(payOk.payment.status, 'captured');

  const webhookPayload = JSON.stringify({ id: 'evt_test_1', event: 'payment.captured', payload: { payment: { entity: { order_id: orderRes.order.id } } } });
  const whSig = crypto.createHmac('sha256', RAZORPAY_WEBHOOK_SECRET).update(webhookPayload).digest('hex');
  expectThrows(() => svc.handleRazorpayWebhook(Buffer.from(webhookPayload), 'invalid'), 400, 'Invalid webhook sig');
  assert.strictEqual(svc.handleRazorpayWebhook(Buffer.from(webhookPayload), whSig).ok, true);
  assert.strictEqual(svc.handleRazorpayWebhook(Buffer.from(webhookPayload), whSig).idempotentDuplicate, true);

  console.log('6. Testing active-only GPS tracking & auto-commission on completion...');
  const barberOtp = svc.sendOtp({ phone: '9842300112' });
  const barberLogin = svc.verifyOtp({ phone: '9842300112', otp: barberOtp.devOtp, role: 'barber' });
  const barber = authCtxFromToken(barberLogin.token);
  svc.transitionBookingStatus(barber, b1.booking.id, { status: 'accepted' });
  let trackingBlocked = false;
  try {
    await svc.updateBookingLocation(barber, b1.booking.id, { lat: 11.933, lng: 79.834 });
  } catch (e) { trackingBlocked = e.status === 400; }
  assert.ok(trackingBlocked, 'Tracking must be blocked before on_the_way');
  svc.transitionBookingStatus(barber, b1.booking.id, { status: 'on_the_way' });
  const loc = await svc.updateBookingLocation(barber, b1.booking.id, { lat: 11.936, lng: 79.825 });
  assert.ok(loc.location.etaMins > 0);
  svc.transitionBookingStatus(barber, b1.booking.id, { status: 'in_service' });
  const done = svc.transitionBookingStatus(barber, b1.booking.id, { status: 'completed' });
  assert.strictEqual(done.booking.commission.pct, 20);
  assert.strictEqual(done.booking.commission.commissionPaise + done.booking.commission.barberPayoutPaise, 54800);

  console.log('7. Testing encrypted ID doc upload (AES-256-GCM) & pending barber online block...');
  const pendingOtp = svc.sendOtp({ phone: '9842300115' });
  const pendingLogin = svc.verifyOtp({ phone: '9842300115', otp: pendingOtp.devOtp, role: 'barber' });
  const pendingBarber = authCtxFromToken(pendingLogin.token);
  expectThrows(() => svc.toggleBarberOnline(pendingBarber, { isOnline: true }), 403, 'Pending barber cannot go online');
  const secretDoc = 'TOP-SECRET-AADHAAR-SAMPLE-CONTENT';
  const uploaded = svc.uploadBarberDocument(pendingBarber, {
    displayName: 'Senthil Kumar', docType: 'aadhaar', mimeType: 'text/plain',
    contentBase64: Buffer.from(secretDoc).toString('base64'), docNumberLast4: '9911', acceptHygienePledge: true
  });
  assert.strictEqual(uploaded.document.isEncrypted, true);
  assert.strictEqual(uploaded.document.docNumberLast4, '9911');
  const encFiles = fs.readdirSync(VAULT_DIR).filter((f) => f.endsWith('.enc'));
  assert.ok(encFiles.length >= 1);
  const cipherBytes = fs.readFileSync(path.join(VAULT_DIR, encFiles[encFiles.length - 1]));
  assert.ok(!cipherBytes.toString('utf8').includes('TOP-SECRET-AADHAAR'), 'Document must be encrypted at rest');
  assert.strictEqual(decryptBuffer(cipherBytes).toString('utf8'), secretDoc);

  console.log('8. Testing Admin password + RFC 6238 TOTP 2FA & barber approval...');
  const step1 = svc.adminLoginStep1({ email: 'admin@trimgo.local', password: process.env.TRIMGO_ADMIN_PASSWORD || 'TrimGoAdmin!2026' });
  assert.strictEqual(step1.mfaRequired, true);
  const challengePayload = verifyToken(step1.challengeToken);
  const totp = generateTotp(process.env.TRIMGO_ADMIN_TOTP_SECRET || 'JBSWY3DPEHPK3PXP');
  const step2 = svc.adminVerify2fa({ code: totp }, challengePayload);
  const admin = authCtxFromToken(step2.token);
  assert.strictEqual(admin.mfaVerified, true);
  svc.adminReviewBarber(admin, 'eeeeeeee-0000-4000-8000-000000000004', { status: 'approved' });
  assert.strictEqual(svc.listVerifiedBarbers().barbers.length, 4, 'Approved barber now visible');

  console.log('9. Testing face-photo consent gate...');
  expectThrows(() => svc.requireFacePhotoConsent(require('./store').loadDb(), customer.id), 403, 'Consent required');
  svc.setConsent(customer, { consentType: 'face_photo_analysis', granted: true, policyVersion: '2026-v1' });
  assert.strictEqual(svc.requireFacePhotoConsent(require('./store').loadDb(), customer.id), true);

  console.log('ALL 9 BACKEND SMOKE TESTS PASSED!');
  // Reset back to clean seed after tests
  resetDbForTests();
}

run().catch((err) => {
  console.error('SMOKE TEST FAILED:', err);
  process.exit(1);
});
