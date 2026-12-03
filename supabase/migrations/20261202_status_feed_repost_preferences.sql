ALTER TABLE public.statuses
  ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'followers'
    CHECK (audience IN ('public', 'followers', 'private')),
  ADD COLUMN IF NOT EXISTS link_url text,
  ADD COLUMN IF NOT EXISTS text_overlay text NOT NULL DEFAULT ''
    CHECK (char_length(text_overlay) <= 280),
  ADD COLUMN IF NOT EXISTS sticker_id text,
  ADD COLUMN IF NOT EXISTS video_url text,
  ADD COLUMN IF NOT EXISTS video_start numeric(8, 3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS video_end numeric(8, 3);

ALTER TABLE public.statuses DROP CONSTRAINT IF EXISTS statuses_link_url_https;
ALTER TABLE public.statuses
  ADD CONSTRAINT statuses_link_url_https
  CHECK (link_url IS NULL OR link_url LIKE 'https://%');

ALTER TABLE public.statuses DROP CONSTRAINT IF EXISTS statuses_video_segment;
ALTER TABLE public.statuses
  ADD CONSTRAINT statuses_video_segment
  CHECK (
    video_url IS NULL
    OR (
      video_url LIKE 'https://%'
      AND video_start >= 0
      AND video_end IS NOT NULL
      AND video_end > video_start
    )
  );

ALTER TABLE public.statuses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "statuses_author_or_followers_read" ON public.statuses;
CREATE POLICY "statuses_author_or_followers_read"
ON public.statuses
FOR SELECT TO authenticated
USING (
  expires_at > now()
  AND (
    user_id = auth.uid()
    OR (
      audience = 'public'
    )
    OR (
      audience = 'followers'
      AND EXISTS (
        SELECT 1 FROM public.follows f
        WHERE f.follower_id = auth.uid()
          AND f.followed_id = statuses.user_id
      )
    )
  )
);

ALTER TABLE public.statuses
  DROP CONSTRAINT IF EXISTS statuses_have_content;

ALTER TABLE public.statuses
  ADD CONSTRAINT statuses_have_content
  CHECK (
    char_length(btrim(text)) > 0
    OR image_url IS NOT NULL
    OR video_url IS NOT NULL
  );

DROP POLICY IF EXISTS "statuses_owner_insert" ON public.statuses;
CREATE POLICY "statuses_owner_insert"
ON public.statuses
FOR INSERT TO authenticated
WITH CHECK (
  user_id = auth.uid()
  AND expires_at > now()
);

CREATE TABLE IF NOT EXISTS public.status_reactions (
  status_id uuid NOT NULL REFERENCES public.statuses(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('vibe', 'support', 'inspire')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (status_id, user_id)
);

ALTER TABLE public.status_reactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "status_reactions_read_owner_or_self" ON public.status_reactions;
CREATE POLICY "status_reactions_read_owner_or_self"
ON public.status_reactions
FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  OR EXISTS (
    SELECT 1 FROM public.statuses s
    WHERE s.id = status_reactions.status_id
      AND s.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "status_reactions_insert_owner" ON public.status_reactions;
CREATE POLICY "status_reactions_insert_owner"
ON public.status_reactions
FOR INSERT TO authenticated
WITH CHECK (
  user_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM public.statuses s
    WHERE s.id = status_reactions.status_id
      AND s.expires_at > now()
  )
);

DROP POLICY IF EXISTS "status_reactions_delete_owner" ON public.status_reactions;
CREATE POLICY "status_reactions_delete_owner"
ON public.status_reactions
FOR DELETE TO authenticated
USING (user_id = auth.uid());

CREATE TABLE IF NOT EXISTS public.status_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status_id uuid NOT NULL REFERENCES public.statuses(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(status_id, reporter_id)
);

ALTER TABLE public.status_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "status_reports_insert_owner" ON public.status_reports;
CREATE POLICY "status_reports_insert_owner"
ON public.status_reports
FOR INSERT TO authenticated
WITH CHECK (reporter_id = auth.uid());

DROP POLICY IF EXISTS "status_reports_owner_read" ON public.status_reports;
CREATE POLICY "status_reports_owner_read"
ON public.status_reports
FOR SELECT TO authenticated
USING (reporter_id = auth.uid());

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS hide_reposts_in_own_feed boolean NOT NULL DEFAULT true;

GRANT INSERT (
  user_id, text, image_url, music_url, music_duration, audience, link_url,
  text_overlay, sticker_id, video_url, video_start, video_end
) ON TABLE public.statuses TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.status_reactions TO authenticated;
GRANT SELECT, INSERT ON public.status_reports TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Rollback:
-- DROP TABLE IF EXISTS public.status_reports;
-- DROP TABLE IF EXISTS public.status_reactions;
-- ALTER TABLE public.statuses DROP COLUMN IF EXISTS audience, DROP COLUMN IF EXISTS link_url,
--   DROP COLUMN IF EXISTS text_overlay, DROP COLUMN IF EXISTS sticker_id,
--   DROP COLUMN IF EXISTS video_url, DROP COLUMN IF EXISTS video_start, DROP COLUMN IF EXISTS video_end;
-- ALTER TABLE public.profiles DROP COLUMN IF EXISTS hide_reposts_in_own_feed;
