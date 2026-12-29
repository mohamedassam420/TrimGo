const crypto = require('crypto');

const IS_DEV = (process.env.TRIMGO_ENV || 'development') !== 'production';
const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || '';
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'trimgo-dev-razorpay-secret';
const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || 'trimgo-dev-razorpay-webhook-secret';
const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY || '';
const FCM_SERVER_KEY = process.env.FCM_SERVER_KEY || '';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function estimateEta(fromLat, fromLng, toLat, toLng) {
  if (GOOGLE_MAPS_API_KEY) {
    try {
      const url =
        `https://maps.googleapis.com/maps/api/distancematrix/json` +
        `?origins=${encodeURIComponent(`${fromLat},${fromLng}`)}` +
        `&destinations=${encodeURIComponent(`${toLat},${toLng}`)}` +
        `&mode=driving&key=${encodeURIComponent(GOOGLE_MAPS_API_KEY)}`;
      const res = await fetch(url);
      const data = await res.json();
      const el = data?.rows?.[0]?.elements?.[0];
      if (el?.status === 'OK') {
        return {
          source: 'google_maps',
          distanceKm: Number((el.distance.value / 1000).toFixed(2)),
          etaMins: Math.max(1, Math.round(el.duration.value / 60))
        };
      }
    } catch {
      // Fallback to Haversine estimate below
    }
  }
  const straightKm = haversineKm(fromLat, fromLng, toLat, toLng);
  const roadKm = Math.max(0.4, straightKm * 1.32);
  // Puducherry urban two-wheeler average ~22 km/h + 2 min prep
  const etaMins = Math.max(4, Math.round((roadKm / 22) * 60) + 2);
  return {
    source: 'haversine_fallback',
    distanceKm: Number(roadKm.toFixed(2)),
    etaMins
  };
}

async function createRazorpayOrder({ amountPaise, currency = 'INR', receipt, notes = {} }) {
  if (RAZORPAY_KEY_ID && !RAZORPAY_KEY_ID.includes('placeholder') && RAZORPAY_KEY_SECRET) {
    const auth = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64');
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ amount: amountPaise, currency, receipt, notes })
    });
    if (!res.ok) {
      const txt = await res.text();
      const err = new Error(`Razorpay order creation failed: ${txt}`);
      err.status = 502;
      throw err;
    }
    const order = await res.json();
    return { mode: 'live', keyId: RAZORPAY_KEY_ID, order };
  }

  // Deterministic dev order (verified with HMAC-SHA256 using RAZORPAY_KEY_SECRET)
  const orderId = `order_dev_${crypto.randomBytes(8).toString('hex')}`;
  return {
    mode: 'dev_mock',
    keyId: 'rzp_test_trimgo_local',
    order: {
      id: orderId,
      entity: 'order',
      amount: amountPaise,
      amount_paid: 0,
      amount_due: amountPaise,
      currency,
      receipt,
      status: 'created',
      notes
    }
  };
}

async function sendFcmPush({ tokens = [], title, body, data = {} }) {
  if (!tokens.length) return { sent: false, reason: 'no_tokens' };
  if (!FCM_SERVER_KEY) {
    return { sent: false, mode: 'queued_local', reason: 'FCM_SERVER_KEY not configured' };
  }
  try {
    const res = await fetch('https://fcm.googleapis.com/fcm/send', {
      method: 'POST',
      headers: {
        Authorization: `key=${FCM_SERVER_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        registration_ids: tokens,
        notification: { title, body },
        data
      })
    });
    return { sent: res.ok, status: res.status };
  } catch (err) {
    return { sent: false, error: err.message };
  }
}

async function callExternalAiModel({ messages, systemPrompt }) {
  // 1. Prefer Google Gemini if configured
  if (GEMINI_API_KEY) {
    try {
      const contents = messages.slice(-8).map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(m.text || m.content || '') }]
      }));
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: { temperature: 0.6, maxOutputTokens: 320 }
        })
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) return { provider: 'gemini', model: GEMINI_MODEL, reply: text.trim() };
      }
    } catch {
      // Fall through to OpenAI or local TrimGo AI engine
    }
  }

  // 2. Fallback to OpenAI if configured
  if (OPENAI_API_KEY) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${OPENAI_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: OPENAI_MODEL,
          temperature: 0.6,
          max_tokens: 320,
          messages: [
            { role: 'system', content: systemPrompt },
            ...messages.slice(-8).map((m) => ({
              role: m.role === 'assistant' ? 'assistant' : 'user',
              content: String(m.text || m.content || '')
            }))
          ]
        })
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content;
        if (text) return { provider: 'openai', model: OPENAI_MODEL, reply: text.trim() };
      }
    } catch {
      // Fall through to local TrimGo AI engine
    }
  }

  return null;
}

module.exports = {
  IS_DEV,
  RAZORPAY_KEY_ID,
  RAZORPAY_KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET,
  estimateEta,
  createRazorpayOrder,
  sendFcmPush,
  callExternalAiModel
};
