DROP POLICY IF EXISTS "conversations_participant_read" ON public.conversations;
CREATE POLICY "conversations_participant_read"
ON public.conversations
FOR SELECT TO authenticated
USING (
  (conversation_type = 'direct' AND (auth.uid() = participant_one OR auth.uid() = participant_two))
  OR (conversation_type = 'group' AND public.is_conversation_member(id))
);
