import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, dodo-signature, webhook-signature, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

/**
 * Constant-time string equality check to prevent timing attacks on cryptographic signatures.
 */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

/**
 * Normalizes signature headers across raw hex, "v1=<hex>", "sha256=<hex>", or "t=...,v1=<hex>"
 */
function extractSignatureHex(rawHeader: string): string {
  let cleaned = rawHeader.trim();
  if (cleaned.includes(',')) {
    const parts = cleaned.split(',');
    const sigPart = parts.find((p) => {
      const trimmed = p.trim();
      return trimmed.startsWith('v1=') || trimmed.startsWith('sha256=');
    });
    if (sigPart) {
      cleaned = sigPart.trim().split('=')[1] ?? cleaned;
    }
  } else if (cleaned.startsWith('v1=')) {
    cleaned = cleaned.slice(3);
  } else if (cleaned.startsWith('sha256=')) {
    cleaned = cleaned.slice(7);
  }
  return cleaned.trim().toLowerCase();
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  // Safe health-check for automated monitoring
  if (req.method === 'GET') {
    return new Response(
      JSON.stringify({
        status: 'ok',
        service: 'dodo-webhook',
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
    const webhookSecret = Deno.env.get('DODO_WEBHOOK_SECRET')?.trim();
    if (!webhookSecret) {
      console.error('[dodo-webhook] CRITICAL CONFIG ERROR: DODO_WEBHOOK_SECRET is not configured.');
      return new Response(
        JSON.stringify({ error: 'Payment gateway configuration error' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const rawSigHeader = req.headers.get('dodo-signature') ?? req.headers.get('webhook-signature');
    if (!rawSigHeader) {
      console.warn('[dodo-webhook] Rejected webhook request with missing signature header.');
      return new Response(
        JSON.stringify({ error: 'Missing webhook signature header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const bodyText = await req.text();
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(webhookSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );

    const sigBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(bodyText));
    const expectedSig = Array.from(new Uint8Array(sigBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toLowerCase();

    const receivedSig = extractSignatureHex(rawSigHeader);

    if (!timingSafeEqual(receivedSig, expectedSig)) {
      console.error('[dodo-webhook] Invalid signature attempt:', {
        receivedPrefix: receivedSig.substring(0, 10),
        expectedPrefix: expectedSig.substring(0, 10),
      });
      return new Response(
        JSON.stringify({ error: 'Invalid webhook signature' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Parse verified payload
    let event: any;
    try {
      event = JSON.parse(bodyText);
    } catch {
      return new Response(
        JSON.stringify({ error: 'Invalid JSON payload' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log('[dodo-webhook] Verified event received:', event.type ?? event.event_type ?? 'unknown');

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      (Deno.env.get('SB_SERVICE_ROLE_JWT') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'))!
    );

    const eventType = event.type ?? event.event_type;
    const metadata = event.metadata ?? event.data?.metadata ?? {};
    const userId = metadata.user_id;
    const creditsToAdd = parseInt(metadata.credits_to_add ?? '0', 10) || 0;
    const planType = metadata.plan_type ?? 'none';
    const productType = metadata.product_type ?? 'topup';
    const rolloverMax = parseInt(metadata.rollover_max ?? '0', 10) || 0;

    if (!userId) {
      console.warn('[dodo-webhook] Received verified event but no user_id found in metadata');
      return new Response(
        JSON.stringify({ received: true, ignored: 'Missing user_id' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // 1. One-time Topup Purchases
    if (eventType === 'payment.succeeded' || eventType === 'payment_succeeded') {
      if (productType === 'topup' && creditsToAdd > 0) {
        const { data: current } = await supabase
          .from('user_credits')
          .select('topup_credits, credits_remaining, lifetime_credits_purchased')
          .eq('user_id', userId)
          .single();

        await supabase
          .from('user_credits')
          .update({
            topup_credits: (current?.topup_credits ?? 0) + creditsToAdd,
            credits_remaining: (current?.credits_remaining ?? 0) + creditsToAdd,
            lifetime_credits_purchased: (current?.lifetime_credits_purchased ?? 0) + creditsToAdd,
          })
          .eq('user_id', userId);

        await supabase.from('payment_events').insert({
          user_id: userId,
          event_type: 'topup_purchase',
          product_type: 'topup',
          provider: 'dodo',
          credits_added: creditsToAdd,
          amount: event.amount ?? 0,
          dodo_payment_id: event.payment_id ?? event.id,
          status: 'completed',
        });
      }
    }

    // 2. Subscription Activation
    if (eventType === 'subscription.active' || eventType === 'subscription.activated' || eventType === 'subscription_activated') {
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
        provider: 'dodo',
        plan_type: planType,
        credits_added: creditsToAdd,
        amount: event.amount ?? 0,
        dodo_payment_id: event.subscription_id ?? event.id,
        status: 'completed',
      });
    }

    // 3. Subscription Renewed
    if (eventType === 'subscription.renewed' || eventType === 'subscription_renewed') {
      const { data: current } = await supabase
        .from('user_credits')
        .select('subscription_credits, max_rollover')
        .eq('user_id', userId)
        .single();

      const rollover = Math.min(current?.subscription_credits ?? 0, current?.max_rollover ?? 0);

      await supabase
        .from('user_credits')
        .update({
          subscription_credits: creditsToAdd + rollover,
          rollover_credits: rollover,
          credits_used_this_month: 0,
          credits_remaining: creditsToAdd + rollover,
          monthly_reset_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        })
        .eq('user_id', userId);
    }

    // 4. Subscription Cancelled
    if (eventType === 'subscription.cancelled' || eventType === 'subscription_cancelled') {
      await supabase
        .from('user_credits')
        .update({
          plan_status: 'cancelled',
          plan_expires_at: event.current_period_end ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        })
        .eq('user_id', userId);
    }

    // 5. Subscription Expired
    if (eventType === 'subscription.expired' || eventType === 'subscription_expired') {
      await supabase
        .from('user_credits')
        .update({
          plan_type: 'none',
          plan_status: 'expired',
          subscription_credits: 0,
          max_rollover: 0,
          rollover_credits: 0,
        })
        .eq('user_id', userId);

      await supabase
        .from('profiles')
        .update({ plan_type: 'none' })
        .eq('user_id', userId);
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error: any) {
    console.error('[dodo-webhook] Execution error:', error);
    return new Response(
      JSON.stringify({ error: 'Internal processing error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
