CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS event_key text,
  ADD COLUMN IF NOT EXISTS push_sent_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_event_key
  ON public.notifications(event_key)
  WHERE event_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.notify_new_follow()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.follower_id <> NEW.followed_id THEN
    INSERT INTO public.notifications (recipient_id,actor_id,type,event_key)
    VALUES (NEW.followed_id,NEW.follower_id,'follow','follow:' || NEW.follower_id || ':' || NEW.followed_id)
    ON CONFLICT (event_key) WHERE event_key IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_new_post_activity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE post_owner uuid; notification_type text; comment_key uuid; event text;
BEGIN
  SELECT user_id INTO post_owner FROM public.posts WHERE id = NEW.post_id;
  IF post_owner IS NOT NULL AND post_owner <> NEW.user_id THEN
    IF TG_TABLE_NAME = 'comments' THEN
      notification_type := 'comment'; comment_key := NEW.id;
      event := 'comment:' || NEW.id;
    ELSE
      notification_type := 'vibe'; comment_key := NULL;
      event := 'vibe:' || NEW.post_id || ':' || NEW.user_id;
    END IF;
    INSERT INTO public.notifications (recipient_id,actor_id,type,post_id,comment_id,event_key)
    VALUES (post_owner,NEW.user_id,notification_type,NEW.post_id,comment_key,event)
    ON CONFLICT (event_key) WHERE event_key IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  in_app boolean NOT NULL DEFAULT true,
  push_follow boolean NOT NULL DEFAULT true,
  push_vibe boolean NOT NULL DEFAULT true,
  push_comment boolean NOT NULL DEFAULT true,
  push_message boolean NOT NULL DEFAULT true,
  push_status boolean NOT NULL DEFAULT true,
  push_profile_view boolean NOT NULL DEFAULT false,
  push_system boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notification_preferences_owner_select" ON public.notification_preferences;
CREATE POLICY "notification_preferences_owner_select"
ON public.notification_preferences
FOR SELECT TO authenticated
USING (user_id = auth.uid());

DROP POLICY IF EXISTS "notification_preferences_owner_insert" ON public.notification_preferences;
CREATE POLICY "notification_preferences_owner_insert"
ON public.notification_preferences
FOR INSERT TO authenticated
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "notification_preferences_owner_update" ON public.notification_preferences;
CREATE POLICY "notification_preferences_owner_update"
ON public.notification_preferences
FOR UPDATE TO authenticated
USING (user_id = auth.uid())
WITH CHECK (user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE ON public.notification_preferences TO authenticated;

CREATE INDEX IF NOT EXISTS idx_profiles_username_trgm
  ON public.profiles USING gin (lower(username) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_profiles_name_trgm
  ON public.profiles USING gin (lower(name) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_posts_body_trgm
  ON public.posts USING gin (lower(body) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_posts_title_trgm
  ON public.posts USING gin (lower(title) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_posts_tags_gin
  ON public.posts USING gin (tags);

NOTIFY pgrst, 'reload schema';

-- Rollback:
-- DROP TABLE IF EXISTS public.notification_preferences;
-- DROP INDEX IF EXISTS public.idx_notifications_event_key;
-- ALTER TABLE public.notifications DROP COLUMN IF EXISTS event_key;
-- DROP INDEX IF EXISTS public.idx_profiles_username_trgm;
-- DROP INDEX IF EXISTS public.idx_profiles_name_trgm;
-- DROP INDEX IF EXISTS public.idx_posts_body_trgm;
-- DROP INDEX IF EXISTS public.idx_posts_title_trgm;
-- DROP INDEX IF EXISTS public.idx_posts_tags_gin;
