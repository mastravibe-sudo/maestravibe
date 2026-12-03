CREATE TABLE IF NOT EXISTS public.market_listing_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id text NOT NULL,
  seller_id uuid,
  reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(listing_id, reporter_id)
);

ALTER TABLE public.market_listing_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "market_listing_reports_owner_insert" ON public.market_listing_reports;
CREATE POLICY "market_listing_reports_owner_insert"
ON public.market_listing_reports
FOR INSERT TO authenticated
WITH CHECK (reporter_id = auth.uid());

DROP POLICY IF EXISTS "market_listing_reports_owner_read" ON public.market_listing_reports;
CREATE POLICY "market_listing_reports_owner_read"
ON public.market_listing_reports
FOR SELECT TO authenticated
USING (reporter_id = auth.uid());

GRANT SELECT, INSERT ON public.market_listing_reports TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Rollback:
-- DROP TABLE IF EXISTS public.market_listing_reports;
