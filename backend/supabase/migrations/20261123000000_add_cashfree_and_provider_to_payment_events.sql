-- ============================================================================
-- Migration: 20261123000000_add_cashfree_and_provider_to_payment_events.sql
-- Description: Add payment gateway provider ('cashfree' vs 'dodo') and 
--              cashfree_order_id tracking columns to public.payment_events.
-- ============================================================================

ALTER TABLE public.payment_events 
  ADD COLUMN IF NOT EXISTS provider TEXT DEFAULT 'dodo',
  ADD COLUMN IF NOT EXISTS cashfree_order_id TEXT,
  ADD COLUMN IF NOT EXISTS product_type TEXT DEFAULT 'topup';

CREATE INDEX IF NOT EXISTS idx_payment_events_cashfree_order_id ON public.payment_events(cashfree_order_id);
CREATE INDEX IF NOT EXISTS idx_payment_events_provider ON public.payment_events(provider);
