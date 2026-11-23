import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-webhook-signature, x-webhook-timestamp, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

/**
 * Constant-time equality check to prevent timing side-channel attacks on webhook HMACs.
 */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  // Safe health-check
  if (req.method === 'GET') {
    return new Response(
      JSON.stringify({
        status: 'ok',
        service: 'cashfree-webhook',
        gateway: 'Cashfree Payments (India)',
        timestamp: new Date().toISOString(),
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const cashfreeSecret = Deno.env.get('CASHFREE_SECRET_KEY')?.trim();
    if (!cashfreeSecret) {
      console.error('[cashfree-webhook] CRITICAL: CASHFREE_SECRET_KEY is not configured in Supabase secrets.');
      return new Response(
        JSON.stringify({ error: 'Payment gateway configuration error' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const timestamp = req.headers.get('x-webhook-timestamp') || '';
    const receivedSignature = req.headers.get('x-webhook-signature') || '';

    if (!receivedSignature || !timestamp) {
      console.warn('[cashfree-webhook] Missing signature or timestamp headers');
      return new Response(
        JSON.stringify({ error: 'Missing webhook signature headers' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const rawBody = await req.text();

    // Verify Cashfree HMAC-SHA256 signature: Base64(HMAC-SHA256(timestamp + rawBody, secret))
    const dataToSign = timestamp + rawBody;
    const encoder = new TextEncoder();
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      encoder.encode(cashfreeSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );

    const sigBuffer = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(dataToSign));
    const expectedSignature = btoa(String.fromCharCode(...new Uint8Array(sigBuffer)));

    if (!timingSafeEqual(receivedSignature, expectedSignature)) {
      console.error('[cashfree-webhook] Signature verification failed');
      return new Response(
        JSON.stringify({ error: 'Invalid webhook signature' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    let event: any;
    try {
      event = JSON.parse(rawBody);
    } catch {
      return new Response(
        JSON.stringify({ error: 'Invalid JSON body' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log('[cashfree-webhook] Verified Cashfree event:', event.type || 'unknown');

    const orderData = event.data?.order ?? event.data?.link ?? {};
    const paymentData = event.data?.payment ?? {};
    const tags = orderData.order_tags ?? orderData.link_tags ?? {};

    const orderId = orderData.order_id || orderData.link_id || String(paymentData.cf_payment_id || '');
    const userId = tags.user_id;
    const creditsToAdd = parseInt(tags.credits_to_add ?? '0', 10) || 0;
    const planType = tags.plan_type ?? 'none';
    const productType = tags.product_type ?? 'topup';
    const rolloverMax = parseInt(tags.rollover_max ?? '0', 10) || 0;
    const amount = Number(paymentData.payment_amount ?? orderData.order_amount ?? 0);

    if (!userId) {
      console.warn('[cashfree-webhook] Verified event has no user_id in tags:', orderId);
      return new Response(
        JSON.stringify({ received: true, ignored: 'Missing user_id' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      (Deno.env.get('SB_SERVICE_ROLE_JWT') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'))!
    );

    // Idempotency check: don't double-credit if already processed
    if (orderId) {
      const { data: existingPayment } = await supabase
        .from('payment_events')
        .select('id, status')
        .eq('cashfree_order_id', orderId)
        .eq('status', 'completed')
        .maybeSingle();

      if (existingPayment) {
        console.log('[cashfree-webhook] Order already processed successfully:', orderId);
        return new Response(
          JSON.stringify({ received: true, message: 'Already processed' }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    const eventType = String(event.type || '').toUpperCase();
    const paymentStatus = String(paymentData.payment_status || '').toUpperCase();
    const isSuccess =
      paymentStatus === 'SUCCESS' ||
      eventType === 'PAYMENT_SUCCESS_WEBHOOK' ||
      eventType === 'ORDER_PAID' ||
      eventType === 'LINK_PAID';

    if (isSuccess) {
      if (productType === 'topup' && creditsToAdd > 0) {
        const { data: currentCredits } = await supabase
          .from('user_credits')
          .select('topup_credits, credits_remaining, lifetime_credits_purchased')
          .eq('user_id', userId)
          .single();

        await supabase
          .from('user_credits')
          .update({
            topup_credits: (currentCredits?.topup_credits ?? 0) + creditsToAdd,
            credits_remaining: (currentCredits?.credits_remaining ?? 0) + creditsToAdd,
            lifetime_credits_purchased: (currentCredits?.lifetime_credits_purchased ?? 0) + creditsToAdd,
          })
          .eq('user_id', userId);

        await supabase.from('payment_events').insert({
          user_id: userId,
          event_type: 'topup_purchase',
          product_type: 'topup',
          provider: 'cashfree',
          cashfree_order_id: orderId,
          credits_added: creditsToAdd,
          amount: amount,
          currency: 'INR',
          status: 'completed',
        });

        console.log(`[cashfree-webhook] Credited ${creditsToAdd} topup credits to user ${userId}`);
      } else if (productType === 'subscription') {
        await supabase
          .from('user_credits')
          .update({
            plan_type: planType,
            plan_status: 'active',
            subscription_credits: creditsToAdd,
            credits_remaining: creditsToAdd,
            max_rollover: rolloverMax,
            monthly_reset_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          })
          .eq('user_id', userId);

        await supabase
          .from('profiles')
          .update({ plan_type: planType })
          .eq('user_id', userId);

        await supabase.from('payment_events').insert({
          user_id: userId,
          event_type: 'subscription_activated',
          product_type: 'subscription',
          provider: 'cashfree',
          cashfree_order_id: orderId,
          plan_type: planType,
          credits_added: creditsToAdd,
          amount: amount,
          currency: 'INR',
          status: 'completed',
        });

        console.log(`[cashfree-webhook] Activated ${planType} subscription for user ${userId}`);
      }
    } else {
      console.log(`[cashfree-webhook] Non-success payment event for order ${orderId}: ${eventType} / ${paymentStatus}`);
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    console.error('[cashfree-webhook] Error processing event:', err);
    return new Response(
      JSON.stringify({ error: 'Internal processing error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
