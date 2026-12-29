(function () {
  const STORAGE_KEY = 'trimgo_web_state_v1';
  const API = window.TrimGoAPI;
  let currentRole = 'customer';
  let otpTimer = null;
  let expirySec = 300;
  let resendSec = 30;
  let attempts = 0;
  let adminChallengeToken = '';
  const maxAttempts = 5;

  function loadState() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); }
    catch { return {}; }
  }
  function saveSession(userObj, token) {
    if (token) API.setToken(token);
    const s = loadState();
    s.user = userObj;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  }
  function clearSession() {
    API.setToken('');
    const s = loadState();
    delete s.user;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  }

  function fillCodeInputs(selector, code) {
    const boxes = [...document.querySelectorAll(selector)];
    String(code || '').split('').forEach((ch, idx) => {
      if (boxes[idx]) boxes[idx].value = ch;
    });
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 4200);
  }

  // Verify live session against backend
  async function renderSessionBanner() {
    const box = document.getElementById('active-session-box');
    if (API.getToken()) {
      try {
        const me = await API.bootstrap();
        if (me.user) {
          saveSession(me.user);
          document.getElementById('session-user-name').textContent = `Signed in as ${me.user.name}`;
          document.getElementById('session-user-meta').textContent = `${(me.user.role || 'customer').toUpperCase()} · ${me.user.phone || me.user.email || ''} · Server Verified`;
          box.hidden = false;
          return;
        }
      } catch {
        clearSession();
      }
    }
    box.hidden = true;
  }
  document.getElementById('session-logout-btn').onclick = async () => {
    try { await API.logout(); } catch {}
    clearSession();
    renderSessionBanner();
    showToast('Logged out successfully.');
  };

  // Role switching
  function switchRole(role) {
    currentRole = role;
    clearInterval(otpTimer);
    document.querySelectorAll('.role-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.role === role);
    });
    const isAdmin = role === 'admin';
    document.getElementById('phone-auth-section').hidden = isAdmin;
    document.getElementById('admin-auth-section').hidden = !isAdmin;
    document.getElementById('google-divider').hidden = role !== 'customer';
    document.getElementById('page-google-btn').hidden = role !== 'customer';

    // Reset visible substeps
    document.getElementById('step-phone').hidden = false;
    document.getElementById('step-otp').hidden = true;
    document.getElementById('step-customer-profile').hidden = true;
    document.getElementById('step-barber-kyc').hidden = true;
    document.getElementById('admin-step-creds').hidden = false;
    document.getElementById('admin-step-2fa').hidden = true;
  }

  document.querySelectorAll('.role-tab').forEach((btn) => {
    btn.onclick = () => switchRole(btn.dataset.role);
  });

  // Phone OTP Flow
  function startOtpTimers() {
    expirySec = 300;
    resendSec = 30;
    clearInterval(otpTimer);
    const tick = () => {
      const m = String(Math.floor(expirySec / 60)).padStart(2, '0');
      const s = String(expirySec % 60).padStart(2, '0');
      document.getElementById('page-otp-expiry').textContent = `Expires in ${m}:${s}`;
      const rb = document.getElementById('page-resend-btn');
      if (resendSec > 0) {
        rb.disabled = true;
        rb.textContent = `Resend in ${resendSec}s`;
      } else {
        rb.disabled = false;
        rb.textContent = 'Resend OTP';
      }
      if (expirySec > 0) expirySec--;
      if (resendSec > 0) resendSec--;
    };
    tick();
    otpTimer = setInterval(tick, 1000);
  }

  async function sendOtpRequest() {
    const phone = document.getElementById('login-phone-input').value.trim();
    const err = document.getElementById('phone-err');
    if (!/^[6-9]\d{9}$/.test(phone)) {
      err.hidden = false;
      return;
    }
    err.hidden = true;
    const btn = document.getElementById('page-send-otp-btn');
    btn.disabled = true;
    try {
      const res = await API.sendOtp(phone, 'login');
      attempts = 0;
      document.getElementById('page-otp-phone').textContent = res.phone;
      document.getElementById('page-otp-attempts').textContent = `Attempts: 0/${res.maxAttempts || maxAttempts}`;
      document.getElementById('page-otp-err').hidden = true;
      document.getElementById('step-phone').hidden = true;
      document.getElementById('step-otp').hidden = false;
      if (res.devOtp) {
        fillCodeInputs('.page-otp-box', res.devOtp);
        showToast(`OTP sent via backend! Dev OTP: ${res.devOtp}`);
      } else {
        showToast('OTP sent (expires in 5:00).');
      }
      startOtpTimers();
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
      showToast(e.message);
    } finally {
      btn.disabled = false;
    }
  }

  document.getElementById('page-send-otp-btn').onclick = sendOtpRequest;

  document.getElementById('change-phone-btn').onclick = () => {
    clearInterval(otpTimer);
    document.getElementById('step-otp').hidden = true;
    document.getElementById('step-phone').hidden = false;
  };

  document.getElementById('page-resend-btn').onclick = sendOtpRequest;

  document.getElementById('page-verify-otp-btn').onclick = async () => {
    const errEl = document.getElementById('page-otp-err');
    const phone = document.getElementById('login-phone-input').value.trim();
    const code = [...document.querySelectorAll('.page-otp-box')].map((b) => b.value.trim()).join('');
    try {
      const res = await API.verifyOtp({ phone, otp: code, role: currentRole, purpose: 'login' });
      clearInterval(otpTimer);
      errEl.hidden = true;
      saveSession(res.user, res.token);
      document.getElementById('step-otp').hidden = true;
      if (res.user.role === 'barber') {
        document.getElementById('step-barber-kyc').hidden = false;
        showToast('Barber phone verified! Submit ID verification below.');
      } else {
        document.getElementById('cust-name-input').value = res.user.name || 'Arjun Narayanan';
        document.getElementById('cust-email-input').value = res.user.email || '';
        document.getElementById('step-customer-profile').hidden = false;
        showToast('OTP verified on server!');
      }
    } catch (e) {
      attempts++;
      document.getElementById('page-otp-attempts').textContent = `Attempts: ${Math.min(attempts, maxAttempts)}/${maxAttempts}`;
      errEl.textContent = e.message;
      errEl.hidden = false;
    }
  };

  document.getElementById('page-google-btn').onclick = async () => {
    try {
      const res = await API.googleSignIn({ name: 'Arjun Narayanan', email: 'arjun@pondy.local' });
      saveSession(res.user, res.token);
      showToast('Signed in with Google via backend! Redirecting...');
      setTimeout(() => { window.location.href = '/home'; }, 600);
    } catch (e) {
      showToast(e.message);
    }
  };

  document.getElementById('cust-finish-btn').onclick = async () => {
    const name = document.getElementById('cust-name-input').value.trim() || 'Arjun Narayanan';
    const email = document.getElementById('cust-email-input').value.trim();
    try {
      const res = await API.updateProfile({ name, email });
      saveSession(res.user);
      showToast(`Welcome, ${res.user.name}! Redirecting to TrimGo...`);
      setTimeout(() => { window.location.href = '/home'; }, 600);
    } catch (e) {
      showToast(e.message);
    }
  };

  document.getElementById('barber-finish-btn').onclick = async () => {
    if (!document.getElementById('barber-pledge-cb').checked) {
      showToast('Please accept the Hygiene Guidelines pledge first.');
      return;
    }
    const displayName = document.getElementById('barber-name-input').value.trim() || 'Senthil Kumar';
    const docType = document.getElementById('barber-doc-type').value;
    const fileInput = document.getElementById('barber-doc-file');
    let contentBase64 = btoa(`TRIMGO-DEMO-ID-${docType}-${Date.now()}`);
    let mimeType = 'application/pdf';

    if (fileInput.files && fileInput.files[0]) {
      const file = fileInput.files[0];
      mimeType = file.type || 'image/jpeg';
      contentBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }

    try {
      await API.uploadBarberDoc({
        displayName,
        docType,
        mimeType,
        contentBase64,
        docNumberLast4: '4821',
        acceptHygienePledge: true
      });
      showToast('ID encrypted (AES-256-GCM) & submitted! Pending admin approval.');
      setTimeout(() => { window.location.href = '/home'; }, 900);
    } catch (e) {
      showToast(e.message);
    }
  };

  // Admin Email + Password + real RFC 6238 TOTP 2FA
  document.getElementById('admin-next-2fa-btn').onclick = async () => {
    const email = document.getElementById('admin-email-input').value.trim();
    const pass = document.getElementById('admin-pass-input').value;
    try {
      const res = await API.adminLogin(email, pass);
      adminChallengeToken = res.challengeToken;
      document.getElementById('admin-email-lbl').textContent = res.email;
      document.getElementById('admin-step-creds').hidden = true;
      document.getElementById('admin-step-2fa').hidden = false;
      if (res.devTotp) {
        fillCodeInputs('.admin-totp-box', res.devTotp);
        showToast(`2FA challenge ready. Dev TOTP: ${res.devTotp}`);
      }
    } catch (e) {
      showToast(e.message);
    }
  };

  document.getElementById('admin-verify-btn').onclick = async () => {
    const code = [...document.querySelectorAll('.admin-totp-box')].map((b) => b.value.trim()).join('');
    const err = document.getElementById('admin-2fa-err');
    try {
      const res = await API.adminVerify2fa(code, adminChallengeToken);
      err.hidden = true;
      saveSession({ ...res.user, mfaVerified: true }, res.token);
      showToast('Admin 2FA verified on server! Redirecting...');
      setTimeout(() => { window.location.href = '/home'; }, 600);
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
    }
  };

  // Auto-advance OTP inputs
  document.querySelectorAll('.page-otp-box').forEach((box, idx, arr) => {
    box.addEventListener('input', () => { if (box.value && arr[idx + 1]) arr[idx + 1].focus(); });
  });
  document.querySelectorAll('.admin-totp-box').forEach((box, idx, arr) => {
    box.addEventListener('input', () => { if (box.value && arr[idx + 1]) arr[idx + 1].focus(); });
  });

  // 3D Tilt on login card
  const card = document.querySelector('.login-card');
  if (card) {
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      card.style.setProperty('--gx', `${(x * 100).toFixed(1)}%`);
      card.style.setProperty('--gy', `${(y * 100).toFixed(1)}%`);
    });
  }

  renderSessionBanner();
})();
