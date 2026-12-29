// Shared cryptographic & validation helpers for Supabase Edge Functions (Deno)
export const FORBIDDEN_CARD_KEYS = new Set([
  'card_number', 'cardnumber', 'pan', 'number',
  'cvv', 'cvc', 'cvv2', 'pin',
  'expiry', 'exp_month', 'exp_year', 'expmonth', 'expyear', 'track_data'
]);

export function assertNoCardSecrets(obj: unknown, prefix = 'method_meta'): void {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => assertNoCardSecrets(v, `${prefix}[${i}]`));
    return;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (FORBIDDEN_CARD_KEYS.has(k.toLowerCase())) {
      throw new Error(`Forbidden payment secret field rejected: ${prefix}.${k}`);
    }
    assertNoCardSecrets(v, `${prefix}.${k}`);
  }
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-razorpay-signature',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
