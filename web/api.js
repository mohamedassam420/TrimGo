// Thin client for TrimGo Phase 1 Backend API (/api/*)
(function () {
  const TOKEN_KEY = 'trimgo_auth_token_v1';

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
  }
  function setToken(token) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {}
  }

  async function request(method, path, body, customToken) {
    const token = customToken !== undefined ? customToken : getToken();
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.code = data.code;
      err.data = data;
      throw err;
    }
    return data;
  }

  window.TrimGoAPI = {
    getToken,
    setToken,
    health: () => request('GET', '/api/health'),
    publicConfig: () => request('GET', '/api/config/public'),
    bootstrap: () => request('GET', '/api/bootstrap'),
    register: (payload) => request('POST', '/api/auth/register', payload),
    login: (payload) => request('POST', '/api/auth/login', payload),
    exchangeSupabaseSession: (accessToken, role, fullName) =>
      request('POST', '/api/auth/supabase/exchange', { accessToken, role, fullName }),
    sendOtp: (phone, purpose = 'login') => request('POST', '/api/auth/otp/send', { phone, purpose }),
    verifyOtp: (payload) => request('POST', '/api/auth/otp/verify', payload),
    googleSignIn: (payload) => request('POST', '/api/auth/google', payload),
    adminLogin: (email, password) => request('POST', '/api/auth/admin/login', { email, password }),
    adminVerify2fa: (code, challengeToken) => request('POST', '/api/auth/admin/verify-2fa', { code }, challengeToken),
    updateProfile: (payload) => request('PATCH', '/api/auth/profile', payload),
    logout: () => request('POST', '/api/auth/logout'),
    deleteAccount: () => request('DELETE', '/api/auth/account'),
    uploadBarberDoc: (payload) => request('POST', '/api/barber/documents', payload),
    toggleBarberOnline: (isOnline) => request('PATCH', '/api/barber/online', { isOnline }),
    getBarberEarnings: () => request('GET', '/api/barber/earnings'),
    pushBookingLocation: (id, lat, lng, heading = 0) =>
      request('POST', `/api/bookings/${encodeURIComponent(id)}/location`, { lat, lng, heading }),
    getBarberSlots: (barberId, date, durationMins) =>
      request('GET', `/api/barbers/${encodeURIComponent(barberId)}/slots?date=${encodeURIComponent(date)}&durationMins=${durationMins}`),
    listBookings: () => request('GET', '/api/bookings'),
    createBooking: (payload) => request('POST', '/api/bookings', payload),
    updateBookingStatus: (id, status, note) => request('PATCH', `/api/bookings/${encodeURIComponent(id)}/status`, { status, note }),
    cancelBooking: (id, reason) => request('POST', `/api/bookings/${encodeURIComponent(id)}/cancel`, { reason }),
    rescheduleBooking: (id, dateId, slot) => request('POST', `/api/bookings/${encodeURIComponent(id)}/reschedule`, { dateId, slot }),
    getReceipt: (id) => request('GET', `/api/bookings/${encodeURIComponent(id)}/receipt`),
    createRazorpayOrder: (bookingId, methodMeta) => request('POST', '/api/payments/razorpay/order', { bookingId, methodMeta }),
    verifyRazorpayPayment: (payload) => request('POST', '/api/payments/razorpay/verify', payload),
    markNotificationsRead: () => request('POST', '/api/notifications/read'),
    setConsent: (consentType, granted, policyVersion = '2026-v1') =>
      request('POST', '/api/consents', { consentType, granted, policyVersion }),
    aiChat: (message, history = [], photoAttached = false) =>
      request('POST', '/api/ai/chat', { message, history, photoAttached }),
    adminOverview: () => request('GET', '/api/admin/overview'),
    adminBarbers: () => request('GET', '/api/admin/barbers'),
    adminReviewBarber: (id, status, reason) => request('PATCH', `/api/admin/barbers/${encodeURIComponent(id)}/review`, { status, reason }),
    adminReports: () => request('GET', '/api/admin/reports'),
    adminUpdateSettings: (payload) => request('PATCH', '/api/admin/settings', payload),
    adminProcessRefund: (id, status) => request('POST', `/api/admin/refunds/${encodeURIComponent(id)}/process`, { status }),
    adminResolveComplaint: (id, status, resolutionNote) => request('POST', `/api/admin/complaints/${encodeURIComponent(id)}/resolve`, { status, resolutionNote }),
    adminMarkCommissionPaid: (id, payoutReference) => request('POST', `/api/admin/commissions/${encodeURIComponent(id)}/pay`, { payoutReference }),
    adminToggleUser: (id, isActive) => request('PATCH', `/api/admin/users/${encodeURIComponent(id)}/status`, { isActive })
  };
})();
