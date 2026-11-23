import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

interface ProductDef {
  credits: number;
  type: 'topup' | 'subscription';
  plan: string | null;
  rollover_max: number;
  priceUsd: number;
  priceInr: number;
}

const PRODUCTS: Record<string, ProductDef> = {
  // Topup packs
  topup_mini: { credits: 100, type: 'topup', plan: null, rollover_max: 0, priceUsd: 1, priceInr: 94 },
  topup_standard: { credits: 500, type: 'topup', plan: null, rollover_max: 0, priceUsd: 5, priceInr: 470 },
  topup_mega: { credits: 1000, type: 'topup', plan: null, rollover_max: 0, priceUsd: 10, priceInr: 940 },

  // Backward-compatible aliases
  topup_starter: { credits: 100, type: 'topup', plan: null, rollover_max: 0, priceUsd: 1, priceInr: 94 },
  topup_boost: { credits: 500, type: 'topup', plan: null, rollover_max: 0, priceUsd: 5, priceInr: 470 },
  topup_power: { credits: 1000, type: 'topup', plan: null, rollover_max: 0, priceUsd: 10, priceInr: 940 },

  // Subscriptions - Basic
  basic_monthly: { credits: 1800, type: 'subscription', plan: 'basic', rollover_max: 1800, priceUsd: 15, priceInr: 1410 },
  basic_annual: { credits: 1800, type: 'subscription', plan: 'basic', rollover_max: 1800, priceUsd: 144, priceInr: 13536 },

  // Subscriptions - Creator
  creator_monthly: { credits: 5000, type: 'subscription', plan: 'creator', rollover_max: 5000, priceUsd: 39, priceInr: 3666 },
  creator_annual: { credits: 5000, type: 'subscription', plan: 'creator', rollover_max: 5000, priceUsd: 374, priceInr: 35156 },

  // Subscriptions - Pro
  pro_monthly: { credits: 8000, type: 'subscription', plan: 'pro', rollover_max: 8000, priceUsd: 59, priceInr: 5546 },
  pro_annual: { credits: 8000, type: 'subscription', plan: 'pro', rollover_max: 8000, priceUsd: 566, priceInr: 53204 },

  // Subscriptions - Studio
  studio_monthly: { credits: 12000, type: 'subscription', plan: 'studio', rollover_max: 12000, priceUsd: 89, priceInr: 8366 },
  studio_annual: { credits: 12000, type: 'subscription', plan: 'studio', rollover_max: 12000, priceUsd: 854, priceInr: 80276 },
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      (Deno.env.get('SB_ANON_JWT') ?? Deno.env.get('SUPABASE_ANON_KEY'))!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized: Invalid session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const userId = user.id;
    const body = await req.json().catch(() => ({}));
    const { product_id, user_email, billing_country, currency, phone, customer_phone } = body;

    const product = PRODUCTS[product_id];
    if (!product) {
      return new Response(JSON.stringify({ error: `Invalid product: ${product_id}` }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const customerEmail = user.email || user_email || 'customer@thumbai.app';
    const customerName = customerEmail.split('@')[0] || 'Customer';
    const customerPhoneFormatted = (phone || customer_phone || '9999999999').replace(/[^0-9]/g, '').slice(-10) || '9999999999';

    const origin = req.headers.get('origin') || 'https://thumbai.app';
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const projectRef = supabaseUrl.replace('https://', '').split('.')[0];
    const billingPeriod = product_id.includes('_annual') ? 'annual' : product_id.includes('_monthly') ? 'monthly' : 'one_time';

    // Route decision:
    // Indian users -> Cashfree Payments (INR, UPI, Indian Cards, NetBanking)
    // International / Foreigners -> Dodo Payments (USD, Cards, PayPal)
    const isIndian =
      billing_country === 'IN' ||
      String(currency).toUpperCase() === 'INR' ||
      req.headers.get('cf-ipcountry') === 'IN' ||
      req.headers.get('x-vercel-ip-country') === 'IN';

    // =========================================================================
    // 1. CASHFREE PAYMENTS (FOR INDIAN USERS)
    // =========================================================================
    if (isIndian) {
      const cashfreeAppId =
        Deno.env.get('CASHFREE_APP_ID')?.trim() ||
        Deno.env.get('CASHFREE_CLIENT_ID')?.trim();
      const cashfreeSecret = Deno.env.get('CASHFREE_SECRET_KEY')?.trim();

      if (!cashfreeAppId || !cashfreeSecret) {
        console.error('[create-checkout-session] CASHFREE_APP_ID or CASHFREE_SECRET_KEY not set.');
        return new Response(
          JSON.stringify({
            error: 'Indian payment gateway (Cashfree) is not configured yet. Please configure Cashfree credentials or switch currency to USD.',
          }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const isSandbox = Deno.env.get('CASHFREE_ENV') === 'sandbox';
      const cashfreeBase = isSandbox ? 'https://sandbox.cashfree.com/pg' : 'https://api.cashfree.com/pg';
      const orderId = `cf_${userId.replace(/-/g, '').slice(0, 8)}_${Date.now()}`;
      const amountInr = product.priceInr;

      console.log(`[create-checkout-session] Creating Cashfree order for Indian user ${userId}: ₹${amountInr}`);

      // Try creating Cashfree Payment Link first (Universal hosted checkout link for UPI + Cards)
      const linkPayload = {
        link_id: orderId,
        link_amount: amountInr,
        link_currency: 'INR',
        link_purpose: `Thumbly - ${product.credits} Credits`,
        customer_details: {
          customer_id: userId.replace(/-/g, '').slice(0, 30),
          customer_email: customerEmail,
          customer_phone: customerPhoneFormatted,
          customer_name: customerName,
        },
        link_meta: {
          return_url: `${origin}/dashboard?payment=success&link_id={link_id}&plan=${product.plan ?? 'topup'}&provider=cashfree`,
          notify_url: `https://${projectRef}.supabase.co/functions/v1/cashfree-webhook`,
        },
        link_notify: {
          send_sms: false,
          send_email: true,
        },
        link_auto_reminders: false,
      };

      const linkResp = await fetch(`${cashfreeBase}/links`, {
        method: 'POST',
        headers: {
          'x-client-id': cashfreeAppId,
          'x-client-secret': cashfreeSecret,
          'x-api-version': '2023-08-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(linkPayload),
      });

      if (linkResp.ok) {
        const linkData = await linkResp.json();
        const checkoutUrl = linkData.link_url;

        // Record pending payment event
        const supabaseAdmin = createClient(
          supabaseUrl,
          (Deno.env.get('SB_SERVICE_ROLE_JWT') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'))!
        );
        await supabaseAdmin.from('payment_events').insert({
          user_id: userId,
          event_type: product.type === 'topup' ? 'topup_initiated' : 'subscription_initiated',
          product_type: product.type,
          provider: 'cashfree',
          cashfree_order_id: orderId,
          amount: amountInr,
          currency: 'INR',
          plan_type: product.plan,
          credits_added: product.credits,
          status: 'pending',
        });

        return new Response(
          JSON.stringify({
            checkout_url: checkoutUrl,
            order_id: orderId,
            provider: 'cashfree',
            currency: 'INR',
            amount: amountInr,
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      // Fallback: Cashfree /orders endpoint
      const orderPayload = {
        order_id: orderId,
        order_amount: amountInr,
        order_currency: 'INR',
        customer_details: {
          customer_id: userId.replace(/-/g, '').slice(0, 30),
          customer_email: customerEmail,
          customer_phone: customerPhoneFormatted,
          customer_name: customerName,
        },
        order_meta: {
          return_url: `${origin}/dashboard?payment=success&order_id={order_id}&plan=${product.plan ?? 'topup'}&provider=cashfree`,
          notify_url: `https://${projectRef}.supabase.co/functions/v1/cashfree-webhook`,
          payment_methods: 'upi,cc,dc,nb',
        },
        order_tags: {
          user_id: userId,
          product_id: product_id,
          credits_to_add: String(product.credits),
          plan_type: product.plan ?? 'none',
          product_type: product.type,
          billing_period: billingPeriod,
          rollover_max: String(product.rollover_max),
        },
      };

      const orderResp = await fetch(`${cashfreeBase}/orders`, {
        method: 'POST',
        headers: {
          'x-client-id': cashfreeAppId,
          'x-client-secret': cashfreeSecret,
          'x-api-version': '2023-08-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(orderPayload),
      });

      if (!orderResp.ok) {
        const errText = await orderResp.text();
        console.error('[create-checkout-session] Cashfree order failed:', errText);
        return new Response(
          JSON.stringify({ error: 'Failed to create Cashfree payment order', details: errText }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const orderData = await orderResp.json();
      const paymentSessionId = orderData.payment_session_id;
      const checkoutUrl =
        orderData.payments?.url ||
        (isSandbox
          ? `https://sandbox.cashfree.com/order/#${paymentSessionId}`
          : `https://payments.cashfree.com/order/#${paymentSessionId}`);

      return new Response(
        JSON.stringify({
          checkout_url: checkoutUrl,
          payment_session_id: paymentSessionId,
          order_id: orderId,
          provider: 'cashfree',
          currency: 'INR',
          amount: amountInr,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // =========================================================================
    // 2. DODO PAYMENTS (FOR INTERNATIONAL USERS / FOREIGNERS)
    // =========================================================================
    const DODO_SECRET_KEY = Deno.env.get('DODO_SECRET_KEY')?.trim();
    if (!DODO_SECRET_KEY) {
      console.error('[create-checkout-session] DODO_SECRET_KEY not set.');
      return new Response(
        JSON.stringify({ error: 'International payment system (Dodo) is not configured' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log(`[create-checkout-session] Creating Dodo order for Foreign user ${userId}: $${product.priceUsd}`);

    const dodoResponse = await fetch('https://api.dodopayments.com/payments', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${DODO_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        billing: {
          city: null,
          country: billing_country && billing_country !== 'IN' ? billing_country : 'US',
          state: null,
          street: null,
          zipcode: null,
        },
        customer: { email: customerEmail, name: customerName },
        payment_link: true,
        product_cart: [{ product_id: product_id, quantity: 1 }],
        metadata: {
          user_id: userId,
          product_id: product_id,
          credits_to_add: product.credits.toString(),
          plan_type: product.plan ?? 'none',
          product_type: product.type,
          billing_period: billingPeriod,
          rollover_max: product.rollover_max.toString(),
        },
        return_url: `${origin}/dashboard?payment=success&provider=dodo&plan=${product.plan ?? 'topup'}`,
      }),
    });

    if (!dodoResponse.ok) {
      const errText = await dodoResponse.text();
      console.error('Dodo API error:', errText);
      return new Response(
        JSON.stringify({ error: 'Failed to create Dodo checkout', details: errText }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const dodoData = await dodoResponse.json();

    return new Response(
      JSON.stringify({
        checkout_url: dodoData.payment_link ?? dodoData.url ?? dodoData.checkout_url,
        payment_id: dodoData.payment_id,
        provider: 'dodo',
        currency: 'USD',
        amount: product.priceUsd,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error: any) {
    console.error('Checkout error:', error);
    return new Response(
      JSON.stringify({ error: error.message || 'Failed to initialize payment' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
