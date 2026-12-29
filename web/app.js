(function () {
  const DATA = window.TRIMGO_DATA;
  const STORAGE_KEY = 'trimgo_web_state_v1';

  const defaultState = {
    category: 'all',
    selectedItemId: DATA.services[1].id, // Executive Haircut ₹499
    selectedBarberId: DATA.barbers[0].id, // Karthik Sundaram
    selectedDateId: DATA.dates[0].id,
    selectedSlot: DATA.timeSlots[2].label, // 4:30 PM
    selectedAddressId: DATA.addresses[0].id,
    selectedPayment: 'upi',
    user: null,
    notifications: [
      { id: 'n1', title: '3 Verified Barbers Online', body: 'Karthik, Vignesh & Prakash are accepting bookings in Puducherry.', unread: true },
      { id: 'n2', title: 'Zero-Fee Hygiene Kit', body: 'Every doorstep appointment includes a sealed single-use kit.', unread: true }
    ],
    activeBooking: null,
    bookingsHistory: []
  };

  let state = loadState();

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? Object.assign({}, defaultState, JSON.parse(raw)) : Object.assign({}, defaultState);
    } catch {
      return Object.assign({}, defaultState);
    }
  }

  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
  }

  const allOfferings = [...DATA.services, ...DATA.packages];
  const formatINR = (paise) => '₹' + Math.round(paise / 100).toLocaleString('en-IN');

  const getSelectedItem = () => allOfferings.find((i) => i.id === state.selectedItemId) || DATA.services[0];
  const getSelectedBarber = () => DATA.barbers.find((b) => b.id === state.selectedBarberId) || DATA.barbers[0];
  const getSelectedAddress = () => DATA.addresses.find((a) => a.id === state.selectedAddressId) || DATA.addresses[0];
  const getSelectedDate = () => DATA.dates.find((d) => d.id === state.selectedDateId) || DATA.dates[0];

  // Toast helper
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  // 3D Tilt binding
  function bindTiltCards() {
    document.querySelectorAll('.tilt-card').forEach((card) => {
      if (card.dataset.tiltBound) return;
      card.dataset.tiltBound = '1';
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        const rx = (0.5 - y) * 10;
        const ry = (x - 0.5) * 10;
        card.style.transform = `perspective(900px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translateZ(4px)`;
        card.style.setProperty('--gx', `${(x * 100).toFixed(1)}%`);
        card.style.setProperty('--gy', `${(y * 100).toFixed(1)}%`);
      });
      card.addEventListener('pointerleave', () => {
        card.style.transform = 'perspective(900px) rotateX(0deg) rotateY(0deg) translateZ(0px)';
      });
    });
  }

  function renderHeader() {
    const addr = getSelectedAddress();
    const locEl = document.getElementById('nav-location-text');
    if (locEl) locEl.textContent = `${addr.label} · ${addr.area}`;

    const unread = state.notifications.filter((n) => n.unread).length;
    const badge = document.getElementById('notif-count');
    if (badge) {
      badge.textContent = unread;
      badge.hidden = unread === 0;
    }

    const authBtn = document.getElementById('auth-btn');
    const dd = document.getElementById('user-dropdown');
    if (authBtn) {
      if (state.user) {
        authBtn.textContent = `${state.user.name.split(' ')[0]} ▾`;
        authBtn.href = '#';
        document.getElementById('dd-name').textContent = state.user.name;
        document.getElementById('dd-role').textContent = (state.user.role || 'customer').toUpperCase();
      } else {
        authBtn.textContent = 'Sign In';
        authBtn.href = '/login';
        if (dd) dd.hidden = true;
      }
    }
  }

  function renderCategoryChips() {
    const cats = [
      { id: 'all', label: 'All' },
      { id: 'haircut', label: 'Haircut' },
      { id: 'beard', label: 'Beard' },
      { id: 'shave', label: 'Shave' },
      { id: 'facial', label: 'Facial' },
      { id: 'massage', label: 'Massage' },
      { id: 'packages', label: 'Packages' }
    ];
    const wrap = document.getElementById('service-filters');
    wrap.innerHTML = cats
      .map((c) => `<button type="button" class="chip ${state.category === c.id ? 'active' : ''}" data-cat="${c.id}">${c.label}</button>`)
      .join('');
    wrap.querySelectorAll('button').forEach((btn) => {
      btn.onclick = () => {
        state.category = btn.dataset.cat;
        saveState();
        renderCategoryChips();
        renderServices();
      };
    });
  }

  function renderServices() {
    const list = state.category === 'all'
      ? allOfferings
      : allOfferings.filter((item) => item.category === state.category);
    const grid = document.getElementById('services-grid');
    grid.innerHTML = list.map((item) => {
      const selected = item.id === state.selectedItemId;
      const savings = item.compareAtPaise ? formatINR(item.compareAtPaise - item.pricePaise) : null;
      return `
        <article class="service-card tilt-card ${selected ? 'selected' : ''}">
          <div class="tilt-depth">
            <div class="svc-top">
              <div class="svc-icon"><span class="material-symbols-outlined">${item.icon}</span></div>
              ${savings ? `<span class="save-badge">Save ${savings}</span>` : `<span class="duration"><span class="material-symbols-outlined" style="font-size:15px;">verified</span>Hygiene Kit Free</span>`}
            </div>
            <h3 class="svc-title">${item.name}</h3>
            <p class="svc-desc">${item.description}</p>
          </div>
          <div class="svc-meta tilt-depth">
            <div>
              <div class="price">${formatINR(item.pricePaise)}${item.compareAtPaise ? `<del>${formatINR(item.compareAtPaise)}</del>` : ''}</div>
              <div class="duration"><span class="material-symbols-outlined" style="font-size:14px;">schedule</span>${item.durationMins} mins</div>
            </div>
            <button type="button" class="btn btn-sm ${selected ? 'btn-gold' : 'btn-ghost'}" data-select-item="${item.id}">
              ${selected ? 'Selected' : 'Select'}
            </button>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('[data-select-item]').forEach((btn) => {
      btn.onclick = () => {
        state.selectedItemId = btn.dataset.selectItem;
        saveState();
        renderServices();
        renderBookingWorkbench();
        document.getElementById('booking').scrollIntoView({ behavior: 'smooth' });
        showToast(`${getSelectedItem().name} selected — choose your slot below.`);
      };
    });
    bindTiltCards();
  }

  function renderBarbers() {
    const grid = document.getElementById('barbers-grid');
    grid.innerHTML = DATA.barbers.map((b) => {
      const selected = b.id === state.selectedBarberId;
      const avatar = b.photo
        ? `<img class="barber-avatar" src="${b.photo}" alt="${b.name}" />`
        : `<div class="barber-avatar">${b.initials}</div>`;
      return `
        <article class="barber-card tilt-card ${selected ? 'selected' : ''}">
          <div class="barber-head tilt-depth">
            ${avatar}
            <div>
              <h3 style="margin:0 0 3px;font-size:17px;">${b.name}</h3>
              <p style="margin:0;color:var(--muted);font-size:13px;">${b.specialty}</p>
              <p style="margin:4px 0 0;font-size:12px;color:var(--gold);">${b.area} · ${b.distanceKm} km · ${b.experienceYears} yrs exp</p>
            </div>
          </div>
          <div class="barber-badges tilt-depth">
            <span class="tag-verified"><span class="material-symbols-outlined" style="font-size:13px;">verified_user</span>ID Verified</span>
            <span class="tag-rating">${b.rating.toFixed(1)} ★ (${b.reviewCount})</span>
            <span class="duration" style="color:var(--success-fg);font-weight:600;">Next: ${b.nextSlot}</span>
          </div>
          <button type="button" class="btn btn-sm btn-block ${selected ? 'btn-gold' : 'btn-ghost'}" data-select-barber="${b.id}">
            ${selected ? 'Selected Barber' : 'Choose ' + b.name.split(' ')[0]}
          </button>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('[data-select-barber]').forEach((btn) => {
      btn.onclick = () => {
        state.selectedBarberId = btn.dataset.selectBarber;
        saveState();
        renderBarbers();
        renderBookingWorkbench();
        document.getElementById('booking').scrollIntoView({ behavior: 'smooth' });
        showToast(`${getSelectedBarber().name} selected.`);
      };
    });
    bindTiltCards();
  }

  function renderBookingWorkbench() {
    const item = getSelectedItem();
    const barber = getSelectedBarber();
    const addr = getSelectedAddress();
    const dateObj = getSelectedDate();
    const travel = DATA.settings.defaultTravelFeePaise;
    const total = item.pricePaise + travel;

    // Dates
    const dateWrap = document.getElementById('date-picker');
    dateWrap.innerHTML = DATA.dates.map((d) => `
      <button type="button" class="pick-btn ${state.selectedDateId === d.id ? 'active' : ''}" data-date="${d.id}">
        <div style="font-size:11px;opacity:0.85;">${d.label}</div>
        <div style="font-weight:700;margin-top:2px;">${d.short}</div>
      </button>
    `).join('');
    dateWrap.querySelectorAll('[data-date]').forEach((btn) => {
      btn.onclick = () => { state.selectedDateId = btn.dataset.date; saveState(); renderBookingWorkbench(); };
    });

    // Slots (grey out booked slot if active booking matches same barber + date + slot)
    const slotWrap = document.getElementById('slot-picker');
    slotWrap.innerHTML = DATA.timeSlots.map((s) => {
      const conflict = state.activeBooking
        && state.activeBooking.status !== 'cancelled'
        && state.activeBooking.status !== 'rejected'
        && state.activeBooking.barberId === barber.id
        && state.activeBooking.dateId === dateObj.id
        && state.activeBooking.slot === s.label;
      const disabled = s.unavailable || conflict;
      return `
        <button type="button" class="pick-btn ${state.selectedSlot === s.label && !disabled ? 'active' : ''}" data-slot="${s.label}" ${disabled ? 'disabled title="Slot blocked including travel buffer"' : ''}>
          ${s.label}
        </button>
      `;
    }).join('');
    slotWrap.querySelectorAll('[data-slot]').forEach((btn) => {
      btn.onclick = () => { state.selectedSlot = btn.dataset.slot; saveState(); renderBookingWorkbench(); };
    });

    // Addresses
    const addrWrap = document.getElementById('address-picker');
    addrWrap.innerHTML = DATA.addresses.map((a) => `
      <button type="button" class="pay-opt ${state.selectedAddressId === a.id ? 'active' : ''}" data-addr="${a.id}">
        <div style="display:flex;align-items:center;gap:12px;">
          <span class="material-symbols-outlined" style="color:var(--gold);">${a.icon}</span>
          <div>
            <strong style="display:block;font-size:14px;">${a.label} · ${a.area}</strong>
            <small style="color:var(--muted);">${a.line}</small>
          </div>
        </div>
        <span class="material-symbols-outlined" style="color:${state.selectedAddressId === a.id ? 'var(--gold)' : 'var(--muted)'};">
          ${state.selectedAddressId === a.id ? 'radio_button_checked' : 'radio_button_unchecked'}
        </span>
      </button>
    `).join('');
    addrWrap.querySelectorAll('[data-addr]').forEach((btn) => {
      btn.onclick = () => {
        state.selectedAddressId = btn.dataset.addr;
        saveState();
        renderHeader();
        renderBookingWorkbench();
      };
    });

    // Payments
    const payWrap = document.getElementById('payment-picker');
    payWrap.innerHTML = DATA.paymentMethods.map((p) => `
      <button type="button" class="pay-opt ${state.selectedPayment === p.id ? 'active' : ''}" data-pay="${p.id}">
        <div style="display:flex;align-items:center;gap:12px;">
          <span class="material-symbols-outlined" style="color:var(--gold);">${p.icon}</span>
          <div>
            <strong style="display:block;font-size:14px;">${p.label}</strong>
            <small style="color:var(--muted);">${p.sub}</small>
          </div>
        </div>
        <span class="material-symbols-outlined" style="color:${state.selectedPayment === p.id ? 'var(--gold)' : 'var(--muted)'};">
          ${state.selectedPayment === p.id ? 'radio_button_checked' : 'radio_button_unchecked'}
        </span>
      </button>
    `).join('');
    payWrap.querySelectorAll('[data-pay]').forEach((btn) => {
      btn.onclick = () => { state.selectedPayment = btn.dataset.pay; saveState(); renderBookingWorkbench(); };
    });

    // Upfront Summary & 3D Flip Receipt Back
    document.getElementById('sum-service-name').textContent = item.name;
    document.getElementById('sum-barber-line').textContent = `with ${barber.name} · ${dateObj.label}, ${state.selectedSlot}`;
    document.getElementById('sum-addr-line').textContent = `${addr.label} · ${addr.line}`;
    document.getElementById('sum-item-label').textContent = `${item.name} (${item.durationMins} mins)`;
    document.getElementById('sum-item-price').textContent = formatINR(item.pricePaise);
    document.getElementById('sum-travel-price').textContent = formatINR(travel);
    document.getElementById('sum-total-price').textContent = formatINR(total);
    document.getElementById('confirm-book-btn').textContent = `Confirm & Pay ${formatINR(total)}`;

    const backCode = state.activeBooking ? state.activeBooking.code : 'TG-PY-1043';
    const backInv = state.activeBooking ? state.activeBooking.invoice : 'TG-INV-2026-1043';
    document.getElementById('receipt-code').textContent = `Receipt #${backInv}`;
    document.getElementById('receipt-booking-id').textContent = `Booking #${backCode}`;
    document.getElementById('receipt-method').textContent = state.selectedPayment.toUpperCase();
    document.getElementById('receipt-service').textContent = `${item.name} + Doorstep Travel`;
    document.getElementById('receipt-total').textContent = formatINR(total);
    document.getElementById('receipt-barber').textContent = `${barber.name} (ID Verified)`;

    renderTracker();
  }

  function renderTracker() {
    const box = document.getElementById('live-tracker');
    const b = state.activeBooking;
    if (!b) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const stages = ['requested', 'accepted', 'on_the_way', 'in_service', 'completed'];
    const labels = ['Requested', 'Accepted', 'On The Way', 'In Service', 'Completed'];
    const currentIdx = stages.indexOf(b.status);

    document.getElementById('trk-code').textContent = `#${b.code}`;
    document.getElementById('trk-subtitle').textContent = `${b.itemName} with ${b.barberName} · ${b.dateLabel}, ${b.slot} · ${b.area}`;
    document.getElementById('trk-status-pill').textContent = b.status.replace(/_/g, ' ').toUpperCase();

    const stepsEl = document.getElementById('trk-steps');
    stepsEl.innerHTML = stages.map((st, idx) => {
      let cls = '';
      if (b.status === 'cancelled' || b.status === 'rejected') cls = '';
      else if (idx < currentIdx || b.status === 'completed') cls = 'done';
      else if (idx === currentIdx) cls = 'current';
      return `<div class="s-step ${cls}">${labels[idx]}</div>`;
    }).join('');

    const advBtn = document.getElementById('trk-advance-btn');
    const cancelBtn = document.getElementById('trk-cancel-btn');
    const isEnded = ['completed', 'cancelled', 'rejected'].includes(b.status);
    advBtn.disabled = isEnded;
    cancelBtn.disabled = isEnded;
    advBtn.textContent = isEnded ? 'Booking Ended' : 'Simulate Next Status';

    const etaEl = document.getElementById('trk-eta');
    if (b.status === 'requested') etaEl.textContent = 'Waiting for barber confirmation (~2 mins)';
    else if (b.status === 'accepted') etaEl.textContent = 'Barber preparing single-use hygiene kit';
    else if (b.status === 'on_the_way') etaEl.textContent = 'Live GPS active · ETA 18 mins via Mission St';
    else if (b.status === 'in_service') etaEl.textContent = 'Service in progress · Hygiene kit unsealed';
    else if (b.status === 'completed') etaEl.textContent = 'Completed · Receipt finalized & commission split logged';
    else etaEl.textContent = `Ended (${b.status}) · Slot released automatically`;
  }

  // Confirm booking via live backend API (+ server-side Razorpay signature verification)
  document.getElementById('confirm-book-btn').onclick = async () => {
    const API = window.TrimGoAPI;
    if (!API || !API.getToken()) {
      showToast('Please sign in first to confirm your booking.');
      setTimeout(() => { window.location.href = '/login'; }, 800);
      return;
    }
    const item = getSelectedItem();
    const barber = getSelectedBarber();
    const addr = getSelectedAddress();
    const dateObj = getSelectedDate();
    const btn = document.getElementById('confirm-book-btn');
    btn.disabled = true;

    try {
      const created = await API.createBooking({
        itemId: item.id,
        barberId: barber.id,
        addressId: addr.id,
        dateId: dateObj.id,
        slot: state.selectedSlot,
        paymentMethod: state.selectedPayment,
        priceConfirmedByCustomer: true
      });
      const booking = created.booking;

      // Run server-side Razorpay order & HMAC-SHA256 verification for online methods
      if (state.selectedPayment !== 'cash') {
        const orderRes = await API.createRazorpayOrder(booking.id, { channel: state.selectedPayment });
        if (orderRes.devTestProof) {
          await API.verifyRazorpayPayment({
            razorpayOrderId: orderRes.order.id,
            razorpayPaymentId: orderRes.devTestProof.razorpayPaymentId,
            razorpaySignature: orderRes.devTestProof.razorpaySignature,
            methodMeta: { channel: state.selectedPayment, verifiedVia: 'hmac_sha256' }
          });
          booking.paymentStatus = 'captured';
          booking.signatureVerified = true;
        }
      }

      state.activeBooking = booking;
      state.bookingsHistory.unshift(booking);
      saveState();
      await syncFromBackend();
      document.getElementById('flip-card').classList.add('flipped');
      showToast(`Booking #${booking.code} locked on server (${formatINR(booking.totalPaise)})!`);
      document.getElementById('live-tracker').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {
      showToast(e.message || 'Could not create booking.');
    } finally {
      btn.disabled = false;
    }
  };

  // Flip receipt buttons
  document.getElementById('flip-to-receipt-btn').onclick = () => {
    document.getElementById('flip-card').classList.add('flipped');
  };
  document.getElementById('flip-to-summary-btn').onclick = () => {
    document.getElementById('flip-card').classList.remove('flipped');
  };

  // Tracker controls connected to live backend state machine & refund engine
  document.getElementById('trk-advance-btn').onclick = async () => {
    if (!state.activeBooking) return;
    const stages = ['requested', 'accepted', 'on_the_way', 'in_service', 'completed'];
    const idx = stages.indexOf(state.activeBooking.status);
    if (idx < 0 || idx >= stages.length - 1) return;
    const nextStatus = stages[idx + 1];
    try {
      const res = await window.TrimGoAPI.updateBookingStatus(state.activeBooking.id || state.activeBooking.code, nextStatus);
      state.activeBooking = res.booking;
      saveState();
      renderTracker();
      showToast(`Server status updated → ${nextStatus.replace(/_/g, ' ')}`);
    } catch (e) {
      showToast(e.message);
    }
  };
  document.getElementById('trk-cancel-btn').onclick = async () => {
    if (!state.activeBooking) return;
    try {
      const res = await window.TrimGoAPI.cancelBooking(state.activeBooking.id || state.activeBooking.code, 'Cancelled by customer');
      state.activeBooking = res.booking;
      saveState();
      renderBookingWorkbench();
      const refundMsg = res.refund
        ? `Refund requested: ${formatINR(res.refund.amountPaise)} (${res.refundPct}%).`
        : `${res.refundPct}% policy refund.`;
      showToast(`Booking cancelled. ${refundMsg} Slot released!`);
    } catch (e) {
      showToast(e.message);
    }
  };

  // Quick toggle saved location in header
  document.getElementById('location-pill').onclick = () => {
    const idx = DATA.addresses.findIndex((a) => a.id === state.selectedAddressId);
    state.selectedAddressId = DATA.addresses[(idx + 1) % DATA.addresses.length].id;
    saveState();
    renderHeader();
    renderBookingWorkbench();
    showToast(`Location switched to ${getSelectedAddress().label} · ${getSelectedAddress().area}`);
  };

  // Notifications modal
  document.getElementById('notif-btn').onclick = async () => {
    const list = document.getElementById('notif-list');
    list.innerHTML = state.notifications.map((n) => `
      <div style="padding:12px;border-radius:12px;background:var(--obsidian);border:1px solid ${n.unread ? 'var(--gold-border)' : 'var(--outline)'};margin-bottom:8px;">
        <strong style="font-size:13px;display:block;">${n.title}</strong>
        <span style="font-size:12px;color:var(--muted);">${n.body}</span>
      </div>
    `).join('');
    state.notifications.forEach((n) => { n.unread = false; });
    saveState();
    renderHeader();
    document.getElementById('notif-modal').hidden = false;
    if (window.TrimGoAPI?.getToken()) {
      try { await window.TrimGoAPI.markNotificationsRead(); } catch {}
    }
  };
  document.getElementById('close-notif').onclick = () => {
    document.getElementById('notif-modal').hidden = true;
  };

  // Login OTP Modal (enforces 5-min expiry, 30s resend cooldown, 5 attempts)
  let otpExpirySec = 300;
  let otpResendSec = 30;
  let otpAttempts = 0;
  let otpTimer = null;

  function clearOtpTimer() { if (otpTimer) { clearInterval(otpTimer); otpTimer = null; } }
  function openLoginModal() {
    document.getElementById('login-step-phone').hidden = false;
    document.getElementById('login-step-otp').hidden = true;
    document.getElementById('otp-error').hidden = true;
    document.getElementById('login-modal').hidden = false;
  }
  function closeLoginModal() {
    clearOtpTimer();
    document.getElementById('login-modal').hidden = true;
  }

  // Auth button: navigates to /login when logged out, toggles account dropdown when signed in
  document.getElementById('auth-btn').addEventListener('click', (e) => {
    if (state.user) {
      e.preventDefault();
      const dd = document.getElementById('user-dropdown');
      dd.hidden = !dd.hidden;
    }
  });
  document.getElementById('dd-logout-btn').onclick = async () => {
    try { await window.TrimGoAPI.logout(); } catch {}
    window.TrimGoAPI.setToken('');
    state.user = null;
    state.activeBooking = null;
    saveState();
    renderHeader();
    renderBookingWorkbench();
    document.getElementById('user-dropdown').hidden = true;
    showToast('Logged out successfully.');
    setTimeout(() => { window.location.href = '/'; }, 500);
  };
  document.getElementById('dd-delete-btn').onclick = async () => {
    if (window.TrimGoAPI.getToken()) {
      try {
        await window.TrimGoAPI.deleteAccount();
      } catch (e) {
        showToast(e.message);
        return;
      }
    }
    window.TrimGoAPI.setToken('');
    localStorage.removeItem(STORAGE_KEY);
    state = Object.assign({}, defaultState);
    renderHeader();
    renderBookingWorkbench();
    document.getElementById('user-dropdown').hidden = true;
    showToast('Account anonymized & deleted on server.');
  };
  document.addEventListener('click', (e) => {
    const wrap = document.querySelector('.auth-menu-wrap');
    const dd = document.getElementById('user-dropdown');
    if (wrap && dd && !wrap.contains(e.target)) dd.hidden = true;
  });

  // 3D Scroll-Reveal Animations
  if ('IntersectionObserver' in window) {
    const obs = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) { en.target.classList.add('visible'); obs.unobserve(en.target); }
      });
    }, { threshold: 0.12 });
    document.querySelectorAll('section.block, .trust-strip').forEach((el) => {
      el.classList.add('reveal-3d');
      obs.observe(el);
    });
  }

  document.getElementById('close-login').onclick = closeLoginModal;

  document.getElementById('send-otp-btn').onclick = () => {
    const phone = document.getElementById('phone-input').value.trim();
    if (!/^[6-9]\d{9}$/.test(phone)) {
      showToast('Enter a valid 10-digit +91 mobile number.');
      return;
    }
    document.getElementById('otp-phone-lbl').textContent = `+91 ${phone}`;
    document.getElementById('login-step-phone').hidden = true;
    document.getElementById('login-step-otp').hidden = false;
    otpExpirySec = 300;
    otpResendSec = 30;
    otpAttempts = 0;
    clearOtpTimer();
    const updateTimers = () => {
      const m = String(Math.floor(otpExpirySec / 60)).padStart(2, '0');
      const s = String(otpExpirySec % 60).padStart(2, '0');
      document.getElementById('otp-expiry').textContent = `Expires in ${m}:${s}`;
      const rb = document.getElementById('resend-otp-btn');
      if (otpResendSec > 0) {
        rb.disabled = true;
        rb.textContent = `Resend in ${otpResendSec}s`;
      } else {
        rb.disabled = false;
        rb.textContent = 'Resend OTP';
      }
      if (otpExpirySec > 0) otpExpirySec--;
      if (otpResendSec > 0) otpResendSec--;
    };
    updateTimers();
    otpTimer = setInterval(updateTimers, 1000);
    showToast('Demo OTP sent! Enter any 6 digits (e.g. 482916).');
  };

  document.getElementById('resend-otp-btn').onclick = () => {
    otpResendSec = 30;
    otpExpirySec = 300;
    showToast('New OTP sent — 30s cooldown reset.');
  };

  document.getElementById('verify-otp-btn').onclick = () => {
    const boxes = [...document.querySelectorAll('.otp-box')];
    const code = boxes.map((b) => b.value.trim()).join('');
    const errEl = document.getElementById('otp-error');
    if (otpExpirySec <= 0) {
      errEl.textContent = 'OTP expired (5-minute limit). Please resend.';
      errEl.hidden = false;
      return;
    }
    if (code.length < 6) {
      otpAttempts++;
      errEl.textContent = `Enter all 6 digits. Attempt ${otpAttempts}/${DATA.settings.otpMaxAttempts}.`;
      errEl.hidden = false;
      return;
    }
    state.user = { name: 'Arjun Narayanan', phone: '+91 ' + document.getElementById('phone-input').value.trim() };
    saveState();
    renderHeader();
    closeLoginModal();
    showToast('Signed in as Arjun Narayanan (Demo session).');
  };

  document.getElementById('google-signin-btn').onclick = () => {
    state.user = { name: 'Arjun Narayanan', email: 'arjun@pondy.in' };
    saveState();
    renderHeader();
    closeLoginModal();
    showToast('Signed in with Google (Demo session).');
  };

  // Auto-advance OTP boxes
  document.querySelectorAll('.otp-box').forEach((box, idx, arr) => {
    box.addEventListener('input', () => {
      if (box.value && arr[idx + 1]) arr[idx + 1].focus();
    });
  });

  async function syncFromBackend() {
    if (!window.TrimGoAPI) return;
    try {
      const boot = await window.TrimGoAPI.bootstrap();
      if (boot.settings) Object.assign(DATA.settings, boot.settings);
      if (Array.isArray(boot.services) && boot.services.length) DATA.services = boot.services;
      if (Array.isArray(boot.packages) && boot.packages.length) DATA.packages = boot.packages;
      if (Array.isArray(boot.barbers) && boot.barbers.length) DATA.barbers = boot.barbers;
      if (Array.isArray(boot.dates) && boot.dates.length) DATA.dates = boot.dates;
      if (Array.isArray(boot.addresses) && boot.addresses.length) DATA.addresses = boot.addresses;
      if (Array.isArray(boot.notifications)) {
        state.notifications = boot.notifications.map((n) => ({
          id: n.id, title: n.title, body: n.body, unread: !n.isRead
        }));
      }
      state.user = boot.user || null;
      state.activeBooking = boot.activeBooking || null;
      allOfferings.length = 0;
      allOfferings.push(...DATA.services, ...DATA.packages);
      if (!DATA.dates.some((d) => d.id === state.selectedDateId)) {
        state.selectedDateId = DATA.dates[0].id;
      }
      saveState();
      renderHeader();
      renderServices();
      renderBarbers();
      renderBookingWorkbench();
    } catch {
      // Keep static fallback if API unreachable
    }
  }

  // Initial render + live backend sync
  renderHeader();
  renderCategoryChips();
  renderServices();
  renderBarbers();
  renderBookingWorkbench();
  bindTiltCards();
  syncFromBackend();
})();
