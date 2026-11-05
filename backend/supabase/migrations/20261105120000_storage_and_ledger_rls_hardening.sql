-- ============================================================================
-- Migration: 20261105120000_storage_and_ledger_rls_hardening.sql
-- Description:
--   1. Secure the audit ledger: Drop client INSERT policies on credit_transactions
--      and referrals so users cannot insert arbitrary/forged transaction logs.
--   2. Storage policy hardening: Allow users to upload to both:
--      - <user_id>/... (e.g. <user_id>/faces/..., <user_id>/ab-tests/...)
--      - <folder>/<user_id>/... (e.g. faces/<user_id>/..., brand-logos/<user_id>/...)
-- ============================================================================

-- Step 1: Ledger & Audit Protection
-- Disallow clients from inserting their own credit_transactions directly over PostgREST.
-- Only trusted backend functions using service_role or database triggers should insert transactions.
DROP POLICY IF EXISTS "Users can insert their own transactions" ON public.credit_transactions;

-- Disallow clients from inserting arbitrary referrals directly over PostgREST.
DROP POLICY IF EXISTS "Users can insert referrals" ON public.referrals;

-- Step 2: Storage Bucket RLS Flexibility & Security
DROP POLICY IF EXISTS "Users can upload their own thumbnails" ON storage.objects;
CREATE POLICY "Users can upload their own thumbnails"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'thumbnails' AND (
    auth.uid()::text = (storage.foldername(name))[1] OR
    auth.uid()::text = (storage.foldername(name))[2]
  )
);

DROP POLICY IF EXISTS "Users can delete their own thumbnails from storage" ON storage.objects;
CREATE POLICY "Users can delete their own thumbnails from storage"
ON storage.objects FOR DELETE
TO authenticated
USING (
  bucket_id = 'thumbnails' AND (
    auth.uid()::text = (storage.foldername(name))[1] OR
    auth.uid()::text = (storage.foldername(name))[2]
  )
);
