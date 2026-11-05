-- ============================================================================
-- Migration: 20261105110000_fix_ab_tests_public_voting.sql
-- Description: SEC-10 Remediation:
--   1. Allow anonymous/public visitors to SELECT ab_tests with a valid share_id.
--   2. Provide an atomic, secure voting RPC function (record_ab_vote) with
--      SECURITY DEFINER to safely increment counters without opening direct
--      UPDATE access to unauthenticated clients.
-- ============================================================================

-- Step 1: Enable public SELECT on ab_tests for shareable links
DROP POLICY IF EXISTS "Public can view ab_tests by share_id" ON public.ab_tests;
CREATE POLICY "Public can view ab_tests by share_id"
  ON public.ab_tests
  FOR SELECT
  TO anon, authenticated
  USING (share_id IS NOT NULL);

-- Step 2: Atomic stored procedure for casting an A/B vote
CREATE OR REPLACE FUNCTION public.record_ab_vote(
  p_test_id UUID,
  p_fingerprint TEXT,
  p_choice TEXT
)
RETURNS TABLE (
  success BOOLEAN,
  votes_a INT,
  votes_b INT,
  error_message TEXT
) AS $$
DECLARE
  v_votes_a INT;
  v_votes_b INT;
BEGIN
  IF p_choice NOT IN ('a', 'b') THEN
    RETURN QUERY SELECT false, 0, 0, 'Invalid choice; must be a or b'::TEXT;
    RETURN;
  END IF;

  IF p_fingerprint IS NULL OR trim(p_fingerprint) = '' THEN
    RETURN QUERY SELECT false, 0, 0, 'Fingerprint is required'::TEXT;
    RETURN;
  END IF;

  -- Insert vote into ab_votes
  INSERT INTO public.ab_votes (test_id, voter_fingerprint, choice)
  VALUES (p_test_id, p_fingerprint, p_choice);

  -- Atomically increment counter on ab_tests
  IF p_choice = 'a' THEN
    UPDATE public.ab_tests
    SET votes_a = COALESCE(votes_a, 0) + 1
    WHERE id = p_test_id
    RETURNING public.ab_tests.votes_a, public.ab_tests.votes_b INTO v_votes_a, v_votes_b;
  ELSE
    UPDATE public.ab_tests
    SET votes_b = COALESCE(votes_b, 0) + 1
    WHERE id = p_test_id
    RETURNING public.ab_tests.votes_a, public.ab_tests.votes_b INTO v_votes_a, v_votes_b;
  END IF;

  RETURN QUERY SELECT true, COALESCE(v_votes_a, 0), COALESCE(v_votes_b, 0), NULL::TEXT;
EXCEPTION
  WHEN unique_violation THEN
    SELECT public.ab_tests.votes_a, public.ab_tests.votes_b INTO v_votes_a, v_votes_b FROM public.ab_tests WHERE id = p_test_id;
    RETURN QUERY SELECT false, COALESCE(v_votes_a, 0), COALESCE(v_votes_b, 0), 'Already voted'::TEXT;
  WHEN OTHERS THEN
    RETURN QUERY SELECT false, 0, 0, SQLERRM;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Grant execution to public anon and authenticated users
GRANT EXECUTE ON FUNCTION public.record_ab_vote(UUID, TEXT, TEXT) TO anon, authenticated, service_role;
