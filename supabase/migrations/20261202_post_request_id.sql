ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_user_request_id
  ON public.posts(user_id, request_id)
  WHERE request_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';

-- Rollback:
-- DROP INDEX IF EXISTS public.idx_posts_user_request_id;
-- ALTER TABLE public.posts DROP COLUMN IF EXISTS request_id;
