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
  uploadToPrivateBucket,
  getIntegrationStatus
};
