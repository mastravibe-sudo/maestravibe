CREATE TABLE IF NOT EXISTS public.featured_banners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 120),
  image_url text NOT NULL CHECK (image_url LIKE 'https://%'),
  destination text NOT NULL CHECK (
    destination = '/'
    OR (destination LIKE '/%' AND destination NOT LIKE '//%')
  ),
  starts_at timestamptz,
  ends_at timestamptz,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_featured_banners_active_sort
  ON public.featured_banners(active, sort_order, starts_at, ends_at);

ALTER TABLE public.featured_banners ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "featured_banners_public_read_active" ON public.featured_banners;
CREATE POLICY "featured_banners_public_read_active"
ON public.featured_banners
FOR SELECT
USING (
  active
  AND (starts_at IS NULL OR starts_at <= now())
  AND (ends_at IS NULL OR ends_at > now())
);

DROP POLICY IF EXISTS "featured_banners_admin_insert" ON public.featured_banners;
CREATE POLICY "featured_banners_admin_insert"
ON public.featured_banners
FOR INSERT TO authenticated
WITH CHECK (public.is_admin() AND created_by = auth.uid());

DROP POLICY IF EXISTS "featured_banners_admin_update" ON public.featured_banners;
CREATE POLICY "featured_banners_admin_update"
ON public.featured_banners
FOR UPDATE TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "featured_banners_admin_delete" ON public.featured_banners;
CREATE POLICY "featured_banners_admin_delete"
ON public.featured_banners
FOR DELETE TO authenticated
USING (public.is_admin());

GRANT SELECT ON public.featured_banners TO anon, authenticated;
GRANT INSERT (title,image_url,destination,starts_at,ends_at,sort_order,active,created_by)
  ON public.featured_banners TO authenticated;
GRANT UPDATE (title,image_url,destination,starts_at,ends_at,sort_order,active)
  ON public.featured_banners TO authenticated;
GRANT DELETE ON public.featured_banners TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Rollback:
-- DROP TABLE IF EXISTS public.featured_banners;
