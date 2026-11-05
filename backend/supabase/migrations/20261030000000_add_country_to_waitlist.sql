-- Add country column to waitlist table
ALTER TABLE public.waitlist ADD COLUMN IF NOT EXISTS country TEXT;
