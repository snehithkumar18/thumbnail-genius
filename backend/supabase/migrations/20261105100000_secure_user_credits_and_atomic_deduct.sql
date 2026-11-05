-- ============================================================================
-- Migration: 20261105100000_secure_user_credits_and_atomic_deduct.sql
-- Description: SEC-01 & SEC-07 Defensive Hardening:
--  1. Revoke direct client UPDATE policy on public.user_credits (eliminates self-crediting exploit)
--  2. Ensure strict SELECT-only RLS for authenticated users
--  3. Add atomic, row-locking credit deduction function (eliminates TOCTOU race condition)
-- ============================================================================

-- Step 1: Drop the insecure policy that allowed clients to update their own credit records
DROP POLICY IF EXISTS "Users can update their own credits" ON public.user_credits;

-- Step 2: Ensure users can strictly only view (SELECT) their own credits
DROP POLICY IF EXISTS "Users can view their own credits" ON public.user_credits;
CREATE POLICY "Users can view their own credits"
  ON public.user_credits FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Ensure RLS is enabled
ALTER TABLE public.user_credits ENABLE ROW LEVEL SECURITY;

-- Step 3: Implement atomic credit deduction stored procedure with row locking (FOR UPDATE)
CREATE OR REPLACE FUNCTION public.deduct_user_credits(
  p_user_id UUID,
  p_amount INT
)
RETURNS TABLE (
  success BOOLEAN,
  remaining INT,
  error_message TEXT
) AS $$
DECLARE
  v_current INT;
  v_used_total INT;
  v_used_month INT;
BEGIN
  IF p_amount <= 0 THEN
    RETURN QUERY
    SELECT true, c.credits_remaining, NULL::TEXT
    FROM public.user_credits c
    WHERE c.user_id = p_user_id;
    RETURN;
  END IF;

  -- Lock the row to serialize concurrent deduction attempts
  SELECT c.credits_remaining, c.credits_used_total, c.credits_used_this_month
  INTO v_current, v_used_total, v_used_month
  FROM public.user_credits c
  WHERE c.user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 0, 'User credits record not found'::TEXT;
    RETURN;
  END IF;

  IF v_current < p_amount THEN
    RETURN QUERY SELECT false, v_current, 'Insufficient credits'::TEXT;
    RETURN;
  END IF;

  UPDATE public.user_credits
  SET
    credits_remaining = v_current - p_amount,
    credits_used_total = COALESCE(v_used_total, 0) + p_amount,
    credits_used_this_month = COALESCE(v_used_month, 0) + p_amount
  WHERE user_id = p_user_id
  RETURNING public.user_credits.credits_remaining INTO v_current;

  RETURN QUERY SELECT true, v_current, NULL::TEXT;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Grant execution to authenticated users and service_role
GRANT EXECUTE ON FUNCTION public.deduct_user_credits(UUID, INT) TO authenticated, service_role;
