(function () {
  const STORAGE_KEY = 'trimgo_web_state_v1';
  const API = window.TrimGoAPI;
  let currentRole = 'customer';
  let currentMode = 'signin'; // 'signin' | 'signup'
  let adminChallengeToken = '';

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

  // Active session banner
  async function renderSessionBanner() {
    const box = document.getElementById('active-session-box');
    if (API.getToken()) {
      try {
        const me = await API.bootstrap();
        if (me.user) {
          saveSession(me.user);
          document.getElementById('session-user-name').textContent = `Signed in as ${me.user.name}`;
          document.getElementById('session-user-meta').textContent = `${(me.user.role || 'customer').toUpperCase()} · ${me.user.username || me.user.phone || me.user.email || ''} · Saved in Supabase`;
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

  // Sign In / Sign Up mode toggle
  function switchMode(mode) {
    currentMode = mode;
    document.getElementById('mode-signin-btn').classList.toggle('active', mode === 'signin');
    document.getElementById('mode-signup-btn').classList.toggle('active', mode === 'signup');
    document.getElementById('signin-form').hidden = mode !== 'signin';
    document.getElementById('signup-form').hidden = mode !== 'signup';
    document.getElementById('step-barber-kyc').hidden = true;
    document.getElementById('signin-err').hidden = true;
    document.getElementById('signup-err').hidden = true;
  }
  document.getElementById('mode-signin-btn').onclick = () => switchMode('signin');
  document.getElementById('mode-signup-btn').onclick = () => switchMode('signup');

  // Role switching (Customer / Barber / Admin)
  function switchRole(role) {
    currentRole = role;
    document.querySelectorAll('.role-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.role === role);
    });
    const isAdmin = role === 'admin';
    document.getElementById('user-auth-section').hidden = isAdmin;
    document.getElementById('admin-auth-section').hidden = !isAdmin;
    document.getElementById('auth-mode-switch').hidden = isAdmin;
    if (!isAdmin) switchMode(currentMode);
    document.getElementById('admin-step-creds').hidden = false;
    document.getElementById('admin-step-2fa').hidden = true;
  }
  document.querySelectorAll('.role-tab').forEach((btn) => {
    btn.onclick = () => switchRole(btn.dataset.role);
  });

  // SIGN IN (Username + Password -> Supabase DB)
  document.getElementById('signin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('signin-username').value.trim().toLowerCase();
    const password = document.getElementById('signin-password').value;
    const errEl = document.getElementById('signin-err');
    const btn = document.getElementById('signin-submit-btn');

    errEl.hidden = true;
    btn.disabled = true;
    btn.querySelector('span').textContent = 'Signing in...';
    try {
      const res = await API.login({ username, password });
      saveSession(res.user, res.token);
      showToast(`Welcome back, ${res.user.name}! Opening TrimGo...`);
      const target = res.user.role === 'barber' ? '/barber' : '/home';
      setTimeout(() => { window.location.href = target; }, 500);
    } catch (err) {
      errEl.textContent = err.message || 'Invalid username or password.';
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.querySelector('span').textContent = 'Sign In';
    }
  });

  // SIGN UP (Creates real user directly in Supabase auth.users + public.users!)
  document.getElementById('signup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fullName = document.getElementById('signup-name').value.trim();
    const username = document.getElementById('signup-username').value.trim().toLowerCase();
    const phone = document.getElementById('signup-phone').value.trim();
    const password = document.getElementById('signup-password').value;
    const errEl = document.getElementById('signup-err');
    const btn = document.getElementById('signup-submit-btn');

    errEl.hidden = true;
    btn.disabled = true;
    btn.querySelector('span').textContent = 'Creating account...';
    try {
      const res = await API.register({
        fullName,
        username,
        phone: phone || undefined,
        password,
        role: currentRole
      });
      saveSession(res.user, res.token);
      if (res.user.role === 'barber') {
        document.getElementById('auth-mode-switch').hidden = true;
        document.getElementById('signup-form').hidden = true;
        document.getElementById('barber-name-input').value = res.user.name;
        document.getElementById('step-barber-kyc').hidden = false;
        showToast('Barber account saved in Supabase! Complete ID verification below.');
      } else {
        showToast(`Account created & saved in Supabase! Opening Home...`);
        setTimeout(() => { window.location.href = '/home'; }, 600);
      }
    } catch (err) {
      errEl.textContent = err.message || 'Could not create account.';
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.querySelector('span').textContent = 'Create Account';
    }
  });

  // Barber ID Verification after Barber Sign Up
  document.getElementById('barber-finish-btn').onclick = async () => {
    if (!document.getElementById('barber-pledge-cb').checked) {
      showToast('Please accept the Hygiene Guidelines pledge first.');
      return;
    }
    const displayName = document.getElementById('barber-name-input').value.trim() || 'New Barber';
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
      showToast('ID encrypted & saved! Opening Barber Portal...');
      setTimeout(() => { window.location.href = '/barber'; }, 700);
    } catch (e) {
      showToast(e.message);
    }
  };

  // Admin Email + Password + TOTP 2FA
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
      showToast('Admin 2FA verified! Opening Admin Console...');
      setTimeout(() => { window.location.href = '/admin'; }, 600);
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
    }
  };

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
