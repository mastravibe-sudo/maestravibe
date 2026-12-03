-- Threaded comments and comment moderation foundation.
-- Run this file once in the Supabase SQL Editor.

ALTER TABLE public.comments
  ADD COLUMN IF NOT EXISTS parent_id uuid REFERENCES public.comments(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS pinned boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_comments_post_parent_created
  ON public.comments(post_id, parent_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.comment_likes (
  comment_id uuid NOT NULL REFERENCES public.comments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comment_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_comment_likes_comment
  ON public.comment_likes(comment_id);

ALTER TABLE public.comment_likes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "comment_likes_read_visible" ON public.comment_likes;
CREATE POLICY "comment_likes_read_visible"
ON public.comment_likes
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.comments c
    JOIN public.posts p ON p.id = c.post_id
    WHERE c.id = comment_likes.comment_id
      AND (p.share_policy IS NULL OR p.share_policy IN ('everyone', 'followers'))
  )
);

DROP POLICY IF EXISTS "comment_likes_insert_owner" ON public.comment_likes;
CREATE POLICY "comment_likes_insert_owner"
ON public.comment_likes
FOR INSERT TO authenticated
WITH CHECK (
  user_id = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.comments c
    JOIN public.posts p ON p.id = c.post_id
    WHERE c.id = comment_likes.comment_id
      AND (
        p.comment_policy = 'everyone'
        OR (p.comment_policy = 'followers' AND EXISTS (
          SELECT 1 FROM public.follows f
          WHERE f.follower_id = auth.uid() AND f.followed_id = p.user_id
        ))
        OR p.user_id = auth.uid()
      )
  )
);

DROP POLICY IF EXISTS "comment_likes_delete_owner" ON public.comment_likes;
CREATE POLICY "comment_likes_delete_owner"
ON public.comment_likes
FOR DELETE TO authenticated
USING (user_id = auth.uid());

CREATE TABLE IF NOT EXISTS public.comment_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  comment_id uuid NOT NULL REFERENCES public.comments(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(comment_id, reporter_id)
);

ALTER TABLE public.comment_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "comment_reports_insert_owner" ON public.comment_reports;
CREATE POLICY "comment_reports_insert_owner"
ON public.comment_reports
FOR INSERT TO authenticated
WITH CHECK (reporter_id = auth.uid());

DROP POLICY IF EXISTS "comment_reports_owner_read" ON public.comment_reports;
CREATE POLICY "comment_reports_owner_read"
ON public.comment_reports
FOR SELECT TO authenticated
USING (reporter_id = auth.uid());

CREATE TABLE IF NOT EXISTS public.user_blocks (
  blocker_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_blocks_owner_read" ON public.user_blocks;
CREATE POLICY "user_blocks_owner_read"
ON public.user_blocks
FOR SELECT TO authenticated
USING (blocker_id = auth.uid() OR blocked_id = auth.uid());

DROP POLICY IF EXISTS "user_blocks_owner_insert" ON public.user_blocks;
CREATE POLICY "user_blocks_owner_insert"
ON public.user_blocks
FOR INSERT TO authenticated
WITH CHECK (blocker_id = auth.uid());

DROP POLICY IF EXISTS "user_blocks_owner_delete" ON public.user_blocks;
CREATE POLICY "user_blocks_owner_delete"
ON public.user_blocks
FOR DELETE TO authenticated
USING (blocker_id = auth.uid());

GRANT SELECT, INSERT, DELETE ON public.comment_likes TO authenticated;
GRANT SELECT, INSERT ON public.comment_reports TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.user_blocks TO authenticated;

ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "comments_visible_with_post_access" ON public.comments;
CREATE POLICY "comments_visible_with_post_access"
ON public.comments
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.posts p
    WHERE p.id = comments.post_id
      AND (
        p.user_id = auth.uid()
        OR p.share_policy = 'everyone'
        OR (p.share_policy = 'followers' AND EXISTS (
          SELECT 1 FROM public.follows f
          WHERE f.follower_id = auth.uid() AND f.followed_id = p.user_id
        ))
      )
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.user_blocks ub
    WHERE (ub.blocker_id = auth.uid() AND ub.blocked_id = comments.user_id)
       OR (ub.blocker_id = comments.user_id AND ub.blocked_id = auth.uid())
  )
);

DROP POLICY IF EXISTS "comments_insert_allowed" ON public.comments;
CREATE POLICY "comments_insert_allowed"
ON public.comments
FOR INSERT TO authenticated
WITH CHECK (
  user_id = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.posts p
    WHERE p.id = comments.post_id
      AND COALESCE(p.comments_closed, false) = false
      AND p.comment_policy <> 'off'
      AND (
        p.comment_policy = 'everyone'
        OR p.user_id = auth.uid()
        OR (p.comment_policy = 'followers' AND EXISTS (
          SELECT 1 FROM public.follows f
          WHERE f.follower_id = auth.uid() AND f.followed_id = p.user_id
        ))
      )
  )
  AND (
    parent_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.comments parent
      WHERE parent.id = comments.parent_id
        AND parent.post_id = comments.post_id
        AND parent.parent_id IS NULL
    )
  )
);

DROP POLICY IF EXISTS "comments_owner_delete" ON public.comments;
CREATE POLICY "comments_owner_delete"
ON public.comments
FOR DELETE TO authenticated
USING (
  user_id = auth.uid()
  OR EXISTS (
    SELECT 1 FROM public.posts p
    WHERE p.id = comments.post_id AND p.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "comments_owner_pin" ON public.comments;
CREATE POLICY "comments_owner_pin"
ON public.comments
FOR UPDATE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.posts p
    WHERE p.id = comments.post_id AND p.user_id = auth.uid()
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.posts p
    WHERE p.id = comments.post_id AND p.user_id = auth.uid()
  )
);

GRANT SELECT, INSERT, DELETE, UPDATE(pinned) ON public.comments TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Rollback (run only if this migration must be undone):
-- DROP TABLE IF EXISTS public.comment_reports;
-- DROP TABLE IF EXISTS public.comment_likes;
-- DROP TABLE IF EXISTS public.user_blocks;
-- ALTER TABLE public.comments DROP COLUMN IF EXISTS parent_id;
-- ALTER TABLE public.comments DROP COLUMN IF EXISTS pinned;
