import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { assertNoCardSecrets, corsHeaders, hmacSha256Hex, timingSafeEqualHex } from '../_shared/security.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: corsHeaders });

    const body = await req.json();
    assertNoCardSecrets(body.methodMeta);

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, methodMeta = {} } = body;
    const secret = Deno.env.get('RAZORPAY_KEY_SECRET') ?? '';
    if (!secret) throw new Error('RAZORPAY_KEY_SECRET is not configured');

    const expected = await hmacSha256Hex(secret, `${razorpay_order_id}|${razorpay_payment_id}`);
    if (!timingSafeEqualHex(expected, String(razorpay_signature ?? ''))) {
      return new Response(JSON.stringify({ error: 'Invalid payment signature' }), { status: 400, headers: corsHeaders });
    }

    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const { data: payment, error } = await adminClient
      .from('payments')
      .update({
        razorpay_payment_id,
        razorpay_signature_verified: true,
        status: 'captured',
        method_meta: methodMeta,
        paid_at: new Date().toISOString()
      })
      .eq('razorpay_order_id', razorpay_order_id)
      .select()
      .single();

    if (error) return new Response(JSON.stringify({ error: error.message }), { status: 400, headers: corsHeaders });
    return new Response(JSON.stringify({ verified: true, payment }), { status: 200, headers: corsHeaders });
  } catch (err) {
    return new Response(JSON.stringify({ error: String((err as Error).message) }), { status: 400, headers: corsHeaders });
  }
});
