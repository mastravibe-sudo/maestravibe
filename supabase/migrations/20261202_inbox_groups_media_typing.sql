-- Group conversations, video/reply message metadata, scoped typing and message reports.
-- Apply after 20261202_comments_threads_likes.sql, which defines public.user_blocks.

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS conversation_type text NOT NULL DEFAULT 'direct',
  ADD COLUMN IF NOT EXISTS group_name text,
  ADD COLUMN IF NOT EXISTS group_photo_url text,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.conversations
  ALTER COLUMN participant_one DROP NOT NULL,
  ALTER COLUMN participant_two DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS conversations_distinct_participants,
  DROP CONSTRAINT IF EXISTS conversations_participants_unique,
  DROP CONSTRAINT IF EXISTS conversations_type_shape_check,
  ADD CONSTRAINT conversations_type_shape_check CHECK (
    (conversation_type = 'direct'
      AND participant_one IS NOT NULL
      AND participant_two IS NOT NULL
      AND participant_one < participant_two
      AND group_name IS NULL)
    OR
    (conversation_type = 'group'
      AND participant_one IS NULL
      AND participant_two IS NULL
      AND group_name IS NOT NULL
      AND length(btrim(group_name)) BETWEEN 1 AND 80)
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_direct_pair
  ON public.conversations (participant_one, participant_two)
  WHERE conversation_type = 'direct';

CREATE TABLE IF NOT EXISTS public.conversation_members (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_conversation_members_user
  ON public.conversation_members (user_id, conversation_id);

ALTER TABLE public.conversation_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.conversation_members FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.conversation_members TO authenticated;

CREATE OR REPLACE FUNCTION public.is_conversation_member(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conversations c
    WHERE c.id = p_conversation_id
      AND c.conversation_type = 'direct'
      AND auth.uid() IN (c.participant_one, c.participant_two)
  ) OR EXISTS (
    SELECT 1
    FROM public.conversation_members cm
    WHERE cm.conversation_id = p_conversation_id
      AND cm.user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.is_conversation_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_conversation_member(uuid) TO authenticated;

DROP POLICY IF EXISTS "conversations_participant_read" ON public.conversations;
CREATE POLICY "conversations_participant_read"
ON public.conversations
FOR SELECT TO authenticated
USING (public.is_conversation_member(id));

DROP POLICY IF EXISTS "conversations_participant_create" ON public.conversations;
CREATE POLICY "conversations_participant_create"
ON public.conversations
FOR INSERT TO authenticated
WITH CHECK (
  conversation_type = 'direct'
  AND (auth.uid() = participant_one OR auth.uid() = participant_two)
  AND participant_one <> participant_two
);

DROP POLICY IF EXISTS "conversation_members_member_read" ON public.conversation_members;
CREATE POLICY "conversation_members_member_read"
ON public.conversation_members
FOR SELECT TO authenticated
USING (public.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS "profiles_conversation_peer_read" ON public.profiles;
CREATE POLICY "profiles_conversation_peer_read"
ON public.profiles
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.conversations c
    WHERE c.conversation_type = 'direct'
      AND ((c.participant_one = auth.uid() AND c.participant_two = profiles.id)
        OR (c.participant_two = auth.uid() AND c.participant_one = profiles.id))
  )
  OR EXISTS (
    SELECT 1
    FROM public.conversation_members viewer
    JOIN public.conversation_members peer
      ON peer.conversation_id = viewer.conversation_id
    WHERE viewer.user_id = auth.uid()
      AND peer.user_id = profiles.id
  )
);

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS video_url text CHECK (video_url IS NULL OR video_url LIKE 'https://%'),
  ADD COLUMN IF NOT EXISTS reply_to_message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS client_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_sender_client_request
  ON public.messages (sender_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

ALTER TABLE public.messages
  DROP CONSTRAINT IF EXISTS messages_have_content,
  ADD CONSTRAINT messages_have_content CHECK (
    char_length(btrim(body)) > 0
    OR image_url IS NOT NULL
    OR voice_url IS NOT NULL
    OR video_url IS NOT NULL
  );

GRANT INSERT (video_url, reply_to_message_id, client_request_id) ON TABLE public.messages TO authenticated;

DROP POLICY IF EXISTS "messages_participant_read" ON public.messages;
CREATE POLICY "messages_participant_read"
ON public.messages
FOR SELECT TO authenticated
USING (public.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS "messages_participant_send" ON public.messages;
CREATE POLICY "messages_participant_send"
ON public.messages
FOR INSERT TO authenticated
WITH CHECK (
  sender_id = auth.uid()
  AND public.is_conversation_member(conversation_id)
  AND (
    reply_to_message_id IS NULL
    OR EXISTS (
      SELECT 1
      FROM public.messages replied
      WHERE replied.id = reply_to_message_id
        AND replied.conversation_id = messages.conversation_id
    )
  )
  AND (
    NOT EXISTS (
      SELECT 1
      FROM public.conversations c
      JOIN public.user_blocks ub
        ON (ub.blocker_id = auth.uid() AND ub.blocked_id IN (c.participant_one, c.participant_two))
        OR (ub.blocked_id = auth.uid() AND ub.blocker_id IN (c.participant_one, c.participant_two))
      WHERE c.id = messages.conversation_id
        AND c.conversation_type = 'direct'
    )
  )
);

DROP POLICY IF EXISTS "message_reads_participant_read" ON public.message_reads;
CREATE POLICY "message_reads_participant_read"
ON public.message_reads
FOR SELECT TO authenticated
USING (public.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS "message_reads_recipient_insert" ON public.message_reads;
CREATE POLICY "message_reads_recipient_insert"
ON public.message_reads
FOR INSERT TO authenticated
WITH CHECK (
  reader_id = auth.uid()
  AND public.is_conversation_member(conversation_id)
  AND EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.id = message_reads.message_id
      AND m.conversation_id = message_reads.conversation_id
      AND m.sender_id <> auth.uid()
  )
);

CREATE OR REPLACE FUNCTION public.create_group_conversation(p_name text, p_member_ids uuid[], p_photo_url text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  creator_id uuid := auth.uid();
  new_conversation_id uuid;
BEGIN
  IF creator_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Group name must be between 1 and 80 characters';
  END IF;
  IF p_photo_url IS NOT NULL AND (p_photo_url NOT LIKE 'https://%' OR length(p_photo_url) > 2048) THEN
    RAISE EXCEPTION 'Group photo must use HTTPS';
  END IF;
  IF coalesce(array_length(p_member_ids, 1), 0) < 2 THEN
    RAISE EXCEPTION 'Select at least two other people';
  END IF;
  IF creator_id = ANY(p_member_ids)
    OR cardinality(p_member_ids) <> (
      SELECT count(DISTINCT selected.member_id)
      FROM unnest(p_member_ids) AS selected(member_id)
    )
    OR EXISTS (
      SELECT 1
      FROM unnest(p_member_ids) AS selected(selected_id)
      LEFT JOIN public.profiles p ON p.id = selected.selected_id
      WHERE p.id IS NULL
    )
  THEN
    RAISE EXCEPTION 'The selected group members are invalid';
  END IF;

  INSERT INTO public.conversations (conversation_type, group_name, group_photo_url, created_by)
  VALUES ('group', btrim(p_name), p_photo_url, creator_id)
  RETURNING id INTO new_conversation_id;

  INSERT INTO public.conversation_members (conversation_id, user_id, role)
  VALUES (new_conversation_id, creator_id, 'owner');
  INSERT INTO public.conversation_members (conversation_id, user_id, role)
  SELECT new_conversation_id, selected.selected_id, 'member'
  FROM unnest(p_member_ids) AS selected(selected_id);

  RETURN new_conversation_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_group_conversation(text, uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_group_conversation(text, uuid[], text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_group_member_role(
  p_conversation_id uuid,
  p_user_id uuid,
  p_role text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor_role text;
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('admin', 'member') THEN
    RAISE EXCEPTION 'A group role must be admin or member';
  END IF;
  SELECT role INTO actor_role
  FROM public.conversation_members
  WHERE conversation_id = p_conversation_id
    AND user_id = auth.uid();
  IF actor_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the group owner can change member roles';
  END IF;
  UPDATE public.conversation_members
  SET role = p_role
  WHERE conversation_id = p_conversation_id
    AND user_id = p_user_id
    AND role <> 'owner';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Group member not found';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_group_member(p_conversation_id uuid, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor_role text;
  target_role text;
BEGIN
  SELECT role INTO actor_role
  FROM public.conversation_members
  WHERE conversation_id = p_conversation_id
    AND user_id = auth.uid();
  IF actor_role IS NULL THEN
    RAISE EXCEPTION 'You are not a member of this group';
  END IF;
  SELECT role INTO target_role
  FROM public.conversation_members
  WHERE conversation_id = p_conversation_id
    AND user_id = p_user_id;
  IF target_role IS NULL THEN
    RAISE EXCEPTION 'Group member not found';
  END IF;
  IF p_user_id <> auth.uid() AND actor_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Only a group admin can remove another member';
  END IF;
  IF target_role = 'owner' THEN
    RAISE EXCEPTION 'The group owner cannot leave until ownership is transferred';
  END IF;
  DELETE FROM public.conversation_members
  WHERE conversation_id = p_conversation_id AND user_id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_group_member_role(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_group_member_role(uuid, uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.remove_group_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_group_member(uuid, uuid) TO authenticated;

CREATE TABLE IF NOT EXISTS public.chat_message_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reported_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('harassment', 'spam', 'threats', 'other')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, reporter_id),
  CHECK (reporter_id <> reported_user_id)
);

ALTER TABLE public.chat_message_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "chat_message_reports_reporter_insert" ON public.chat_message_reports;
CREATE POLICY "chat_message_reports_reporter_insert"
ON public.chat_message_reports
FOR INSERT TO authenticated
WITH CHECK (
  reporter_id = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.id = message_id
      AND m.sender_id = reported_user_id
      AND m.sender_id <> auth.uid()
      AND public.is_conversation_member(m.conversation_id)
  )
);

DROP POLICY IF EXISTS "chat_message_reports_reporter_read" ON public.chat_message_reports;
CREATE POLICY "chat_message_reports_reporter_read"
ON public.chat_message_reports
FOR SELECT TO authenticated
USING (reporter_id = auth.uid());

DROP POLICY IF EXISTS "chat_message_reports_admin_read" ON public.chat_message_reports;
CREATE POLICY "chat_message_reports_admin_read"
ON public.chat_message_reports
FOR SELECT TO authenticated
USING (public.is_admin());

GRANT SELECT, INSERT ON public.chat_message_reports TO authenticated;

CREATE TABLE IF NOT EXISTS public.chat_media_receipts (
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  delivered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

ALTER TABLE public.chat_media_receipts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "chat_media_receipts_recipient_read" ON public.chat_media_receipts;
CREATE POLICY "chat_media_receipts_recipient_read"
ON public.chat_media_receipts
FOR SELECT TO authenticated
USING (user_id = auth.uid());
GRANT SELECT ON public.chat_media_receipts TO authenticated;

CREATE OR REPLACE FUNCTION public.can_access_typing_topic(p_topic text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  topic_conversation_id uuid;
BEGIN
  IF p_topic !~ '^typing:[0-9a-fA-F-]{36}$' THEN
    RETURN false;
  END IF;
  BEGIN
    topic_conversation_id := split_part(p_topic, ':', 2)::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;
  RETURN public.is_conversation_member(topic_conversation_id);
END;
$$;

REVOKE ALL ON FUNCTION public.can_access_typing_topic(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_typing_topic(text) TO authenticated;

DROP POLICY IF EXISTS "inbox_typing_members_read" ON realtime.messages;
CREATE POLICY "inbox_typing_members_read"
ON realtime.messages
FOR SELECT TO authenticated
USING (extension = 'broadcast' AND public.can_access_typing_topic(realtime.topic()));

DROP POLICY IF EXISTS "inbox_typing_members_send" ON realtime.messages;
CREATE POLICY "inbox_typing_members_send"
ON realtime.messages
FOR INSERT TO authenticated
WITH CHECK (extension = 'broadcast' AND public.can_access_typing_topic(realtime.topic()));

DROP FUNCTION IF EXISTS public.get_inbox_conversation_summaries();
CREATE FUNCTION public.get_inbox_conversation_summaries()
RETURNS TABLE (
  conversation_id uuid,
  participant_one uuid,
  participant_two uuid,
  last_message_at timestamptz,
  last_body text,
  last_image_url text,
  last_sender_id uuid,
  unread_count bigint,
  conversation_type text,
  group_name text,
  group_photo_url text,
  member_count bigint,
  last_video_url text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    c.id,
    c.participant_one,
    c.participant_two,
    c.last_message_at,
    latest.body,
    latest.image_url,
    latest.sender_id,
    (
      SELECT count(*)
      FROM public.messages unread_message
      WHERE unread_message.conversation_id = c.id
        AND unread_message.sender_id <> auth.uid()
        AND NOT EXISTS (
          SELECT 1
          FROM public.message_reads read_receipt
          WHERE read_receipt.message_id = unread_message.id
            AND read_receipt.reader_id = auth.uid()
        )
    ),
    c.conversation_type,
    c.group_name,
    c.group_photo_url,
    CASE WHEN c.conversation_type = 'group' THEN (
      SELECT count(*) FROM public.conversation_members cm WHERE cm.conversation_id = c.id
    ) ELSE 2 END,
    latest.video_url
  FROM public.conversations c
  LEFT JOIN LATERAL (
    SELECT m.body, m.image_url, m.video_url, m.sender_id
    FROM public.messages m
    WHERE m.conversation_id = c.id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) latest ON true
  WHERE public.is_conversation_member(c.id)
  ORDER BY c.last_message_at DESC;
$$;

REVOKE ALL ON FUNCTION public.get_inbox_conversation_summaries() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_inbox_conversation_summaries() TO authenticated;

DROP FUNCTION IF EXISTS public.mark_chat_media_delivered(uuid);
CREATE FUNCTION public.mark_chat_media_delivered(p_message_id uuid)
RETURNS TABLE (image_url text, voice_url text, video_url text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  viewer_id uuid := auth.uid();
  message_sender uuid;
  message_conversation uuid;
  message_body text;
  message_type text;
  stored_image_url text;
  stored_voice_url text;
  stored_video_url text;
  expected_recipients bigint;
  delivered_recipients bigint;
BEGIN
  IF viewer_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT m.sender_id, m.conversation_id, m.body, c.conversation_type, m.image_url, m.voice_url, m.video_url
  INTO message_sender, message_conversation, message_body, message_type, stored_image_url, stored_voice_url, stored_video_url
  FROM public.messages m
  JOIN public.conversations c ON c.id = m.conversation_id
  WHERE m.id = p_message_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF message_sender = viewer_id OR NOT public.is_conversation_member(message_conversation) THEN
    RAISE EXCEPTION 'Only a recipient can mark chat media delivered';
  END IF;

  IF stored_image_url IS NOT NULL OR stored_voice_url IS NOT NULL OR stored_video_url IS NOT NULL THEN
    INSERT INTO public.chat_media_receipts (message_id, user_id)
    VALUES (p_message_id, viewer_id)
    ON CONFLICT (message_id, user_id) DO NOTHING;

    IF message_type = 'group' THEN
      SELECT count(*) INTO expected_recipients
      FROM public.conversation_members cm
      WHERE cm.conversation_id = message_conversation
        AND cm.user_id <> message_sender;
    ELSE
      expected_recipients := 1;
    END IF;
    SELECT count(*) INTO delivered_recipients
    FROM public.chat_media_receipts receipt
    WHERE receipt.message_id = p_message_id
      AND receipt.user_id <> message_sender;

    IF delivered_recipients < expected_recipients THEN
      RETURN QUERY SELECT NULL::text, NULL::text, NULL::text;
      RETURN;
    END IF;

    UPDATE public.messages
    SET body = CASE
          WHEN char_length(btrim(message_body)) > 0 THEN message_body
          WHEN stored_voice_url IS NOT NULL THEN 'Voice message'
          WHEN stored_video_url IS NOT NULL THEN 'Video'
          ELSE 'Photo'
        END,
        image_url = NULL,
        voice_url = NULL,
        video_url = NULL
    WHERE id = p_message_id;
    DELETE FROM public.chat_media_receipts WHERE message_id = p_message_id;
  END IF;
  RETURN QUERY SELECT stored_image_url, stored_voice_url, stored_video_url;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_chat_media_delivered(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_chat_media_delivered(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.notify_new_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_conversation public.conversations%ROWTYPE;
BEGIN
  SELECT * INTO target_conversation
  FROM public.conversations
  WHERE id = NEW.conversation_id;

  IF target_conversation.conversation_type = 'group' THEN
    INSERT INTO public.notifications (recipient_id, actor_id, type, message_id)
    SELECT cm.user_id, NEW.sender_id, 'message', NEW.id
    FROM public.conversation_members cm
    WHERE cm.conversation_id = NEW.conversation_id
      AND cm.user_id <> NEW.sender_id;
  ELSE
    INSERT INTO public.notifications (recipient_id, actor_id, type, message_id)
    VALUES (
      CASE
        WHEN target_conversation.participant_one = NEW.sender_id THEN target_conversation.participant_two
        WHEN target_conversation.participant_two = NEW.sender_id THEN target_conversation.participant_one
        ELSE NULL
      END,
      NEW.sender_id,
      'message',
      NEW.id
    );
  END IF;
  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';

-- Rollback note: restoring 1:1-only behavior requires removing the new realtime policies,
-- report/member tables and RPCs, restoring the original summary/media functions and policies,
-- then dropping the added message/conversation columns. Group data is lost if group tables
-- and conversations are removed; export it before rollback.
