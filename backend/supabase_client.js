// Zero-dependency Supabase PostgREST + Storage client adapter (uses Node built-in fetch)
// Activates automatically when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set in backend/.env.

function isConfigured() {
  const url = process.env.SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  return Boolean(url.startsWith('https://') && !url.includes('your-project') && key && !key.includes('your-service-role'));
}

function getHeaders(extra = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    ...extra
  };
}

async function ping() {
  if (!isConfigured()) return { connected: false, mode: 'local_store' };
  try {
    const url = `${process.env.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/platform_settings?select=id&limit=1`;
    const res = await fetch(url, { headers: getHeaders() });
    return { connected: res.ok, mode: res.ok ? 'supabase_live' : 'supabase_error', status: res.status };
  } catch (err) {
    return { connected: false, mode: 'supabase_unreachable', error: err.message };
  }
}

async function select(table, query = '') {
  if (!isConfigured()) return null;
  const base = process.env.SUPABASE_URL.replace(/\/+$/, '');
  const res = await fetch(`${base}/rest/v1/${encodeURIComponent(table)}${query ? `?${query}` : ''}`, {
    headers: getHeaders()
  });
  if (!res.ok) throw new Error(`Supabase SELECT ${table} failed (${res.status}): ${await res.text()}`);
  return res.json();
}

async function insert(table, row) {
  if (!isConfigured()) return null;
  const base = process.env.SUPABASE_URL.replace(/\/+$/, '');
  const res = await fetch(`${base}/rest/v1/${encodeURIComponent(table)}`, {
    method: 'POST',
    headers: getHeaders({ Prefer: 'return=representation' }),
    body: JSON.stringify(row)
  });
  if (!res.ok) throw new Error(`Supabase INSERT ${table} failed (${res.status}): ${await res.text()}`);
  return res.json();
}

async function upsert(table, row, onConflict = 'id') {
  if (!isConfigured()) return null;
  const base = process.env.SUPABASE_URL.replace(/\/+$/, '');
  const qs = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : '';
  const res = await fetch(`${base}/rest/v1/${encodeURIComponent(table)}${qs}`, {
    method: 'POST',
    headers: getHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' }),
    body: JSON.stringify(row)
  });
  if (!res.ok) throw new Error(`Supabase UPSERT ${table} failed (${res.status}): ${await res.text()}`);
  return res.json();
}

async function patch(table, filterQuery, fields) {
  if (!isConfigured()) return null;
  const base = process.env.SUPABASE_URL.replace(/\/+$/, '');
  const res = await fetch(`${base}/rest/v1/${encodeURIComponent(table)}?${filterQuery}`, {
    method: 'PATCH',
    headers: getHeaders({ Prefer: 'return=representation' }),
    body: JSON.stringify(fields)
  });
  if (!res.ok) throw new Error(`Supabase PATCH ${table} failed (${res.status}): ${await res.text()}`);
  return res.json();
}

async function uploadToPrivateBucket(bucket, objectPath, buffer, contentType = 'application/octet-stream') {
  if (!isConfigured()) return null;
  const base = process.env.SUPABASE_URL.replace(/\/+$/, '');
  const res = await fetch(`${base}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath}`, {
    method: 'POST',
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': contentType,
      'x-upsert': 'true'
    },
    body: buffer
  });
  if (!res.ok) throw new Error(`Supabase Storage upload failed (${res.status}): ${await res.text()}`);
  return { bucket, path: objectPath };
}

// Create (or confirm existing) user in Supabase Auth (auth.users) so public.users FK always succeeds
async function ensureAuthUser({ id, phone, email, fullName }) {
  if (!isConfigured()) return null;
  const base = process.env.SUPABASE_URL.replace(/\/+$/, '');
  const payload = {
    id,
    ...(phone ? { phone, phone_confirm: true } : {}),
    ...(email ? { email, email_confirm: true } : {}),
    user_metadata: { full_name: fullName || 'TrimGo User' }
  };
  const res = await fetch(`${base}/auth/v1/admin/users`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify(payload)
  });
  if (res.ok) return res.json();
  const txt = await res.text();
  // 422 / already exists -> treat as idempotent if same user was created earlier
  if (res.status === 422 || /already been registered|already exists|duplicate/i.test(txt)) {
    return { alreadyExists: true, id };
  }
  throw new Error(`Supabase Auth admin create failed (${res.status}): ${txt}`);
}

async function deleteAuthUser(userId) {
  if (!isConfigured()) return null;
  const base = process.env.SUPABASE_URL.replace(/\/+$/, '');
  const res = await fetch(`${base}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
    headers: getHeaders()
  });
  if (res.ok || res.status === 404) return { deleted: true };
  throw new Error(`Supabase Auth admin delete failed (${res.status}): ${await res.text()}`);
}

// Server-side verify a real Supabase Auth user JWT (access_token)
async function getAuthUserFromToken(accessToken) {
  if (!isConfigured()) throw new Error('Supabase is not configured on this server.');
  if (!accessToken || typeof accessToken !== 'string') throw new Error('Missing Supabase access token.');
  const base = process.env.SUPABASE_URL.replace(/\/+$/, '');
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const res = await fetch(`${base}/auth/v1/user`, {
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`
    }
  });
  if (!res.ok) {
    const errText = await res.text();
    const err = new Error(`Invalid or expired Supabase session (${res.status}): ${errText}`);
    err.status = 401;
    throw err;
  }
  return res.json();
}

function getPublicConfig() {
  const url = process.env.SUPABASE_URL || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || '';
  const ready = Boolean(url.startsWith('https://') && !url.includes('your-project') && anonKey && !anonKey.includes('your-anon'));
  return {
    supabaseConfigured: ready,
    supabaseUrl: ready ? url.replace(/\/+$/, '') : '',
    supabaseAnonKey: ready ? anonKey : '',
    emailOtpEnabled: ready
  };
}

async function del(table, filterQuery) {
  if (!isConfigured()) return null;
  const base = process.env.SUPABASE_URL.replace(/\/+$/, '');
  const res = await fetch(`${base}/rest/v1/${encodeURIComponent(table)}?${filterQuery}`, {
    method: 'DELETE',
    headers: getHeaders()
  });
  if (!res.ok) throw new Error(`Supabase DELETE ${table} failed (${res.status}): ${await res.text()}`);
  return { ok: true };
}

function getIntegrationStatus() {
  const rzKey = process.env.RAZORPAY_KEY_ID || '';
  const mapsKey = process.env.GOOGLE_MAPS_API_KEY || '';
  const fcmKey = process.env.FCM_SERVER_KEY || '';
  const geminiKey = process.env.GEMINI_API_KEY || '';
  const openaiKey = process.env.OPENAI_API_KEY || '';
  return {
    envMode: process.env.TRIMGO_ENV || 'development',
    supabase: isConfigured() ? 'configured' : 'local_fallback',
    razorpay: rzKey && !rzKey.includes('placeholder') ? 'configured' : 'dev_mock',
    googleMaps: mapsKey ? 'configured' : 'haversine_fallback',
    fcm: fcmKey ? 'configured' : 'local_queue',
    aiModel: geminiKey ? 'gemini' : openaiKey ? 'openai' : 'local_concierge',
    secretsHardened: Boolean(
      process.env.TRIMGO_SESSION_SECRET &&
      process.env.TRIMGO_OTP_SECRET &&
      process.env.TRIMGO_DOC_ENCRYPTION_KEY &&
      !process.env.TRIMGO_SESSION_SECRET.includes('change-me')
    )
  };
}

module.exports = {
  isConfigured,
  ping,
  select,
  insert,
  upsert,
  patch,
  del,
  uploadToPrivateBucket,
  ensureAuthUser,
  deleteAuthUser,
  getAuthUserFromToken,
  getPublicConfig,
  getIntegrationStatus
};
