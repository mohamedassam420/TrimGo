import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { hmacSha256Hex, timingSafeEqualHex } from '../_shared/security.ts';

Deno.serve(async (req) => {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get('x-razorpay-signature') ?? '';
    const webhookSecret = Deno.env.get('RAZORPAY_WEBHOOK_SECRET') ?? '';
    if (!webhookSecret) return new Response('Webhook secret missing', { status: 500 });

    const expected = await hmacSha256Hex(webhookSecret, rawBody);
    if (!timingSafeEqualHex(expected, signature)) {
      return new Response(JSON.stringify({ error: 'Invalid webhook signature' }), { status: 400 });
    }

    const event = JSON.parse(rawBody);
    const eventId = event.id ?? event.payload?.payment?.entity?.id ?? null;
    const orderId = event.payload?.payment?.entity?.order_id ?? null;
    if (!orderId) return new Response(JSON.stringify({ ok: true, ignored: true }), { status: 200 });

    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    if (eventId) {
      const { data: existing } = await adminClient
        .from('payments')
        .select('id')
        .eq('razorpay_webhook_event_id', eventId)
        .maybeSingle();
      if (existing) return new Response(JSON.stringify({ ok: true, duplicate: true }), { status: 200 });
    }

    const status = event.event === 'payment.captured' ? 'captured' : event.event === 'payment.failed' ? 'failed' : undefined;
    if (status) {
      await adminClient
        .from('payments')
        .update({
          status,
          razorpay_webhook_event_id: eventId,
          razorpay_signature_verified: status === 'captured',
          paid_at: status === 'captured' ? new Date().toISOString() : null
        })
        .eq('razorpay_order_id', orderId);
    }

    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  } catch (err) {
    return new Response(JSON.stringify({ error: String((err as Error).message) }), { status: 400 });
  }
});
