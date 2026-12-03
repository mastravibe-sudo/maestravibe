"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Copy, Send, Share2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useOverlayHistory } from "@/lib/useOverlayHistory";
import { SITE_URL } from "@/lib/site";
import { Avatar } from "@/components/postUtils";

type SharePerson = { id: string; username: string; name: string | null; avatar_url: string | null };

const subscribeNoop = () => () => undefined;

export default function ShareSheet({
  postId,
  sharePolicy,
  onClose,
}: {
  postId: string;
  sharePolicy: "everyone" | "followers" | "nobody";
  onClose: () => void;
}) {
  const isClient = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const [contacts, setContacts] = useState<SharePerson[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [me, setMe] = useState<string | null>(null);
  const link = `${SITE_URL}/p/${postId}`;

  useOverlayHistory(onClose);

  useEffect(() => {
    const supabase = createClient();
    let active = true;
    void supabase.auth.getUser().then(async ({ data }) => {
      const userId = data.user?.id ?? null;
      if (!active) return;
      setMe(userId);
      if (!userId) return;
      const { data: follows } = await supabase.from("follows").select("followed_id").eq("follower_id", userId).limit(30);
      const ids = (follows ?? []).map((row) => row.followed_id as string);
      if (!ids.length) return;
      const { data: profiles } = await supabase.from("profiles").select("id,username,name,avatar_url").in("id", ids).limit(30);
      if (active) setContacts((profiles ?? []) as SharePerson[]);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setNotice("Link copied.");
    } catch {
      setError("Could not copy the link.");
    }
  };

  const nativeShare = async () => {
    if (!navigator.share) {
      await copy();
      return;
    }
    try {
      await navigator.share({ title: "Maestra Vibe post", url: link });
      setNotice("Shared.");
    } catch (shareError) {
      if (!(shareError instanceof DOMException && shareError.name === "AbortError")) setError("Could not open device share.");
    }
  };

  const sendToContact = async (contact: SharePerson) => {
    if (!me || busyId) return;
    setBusyId(contact.id);
    setError("");
    setNotice("");
    const supabase = createClient();
    const [participantOne, participantTwo] = [me, contact.id].sort();
    const { data: existing } = await supabase
      .from("conversations")
      .select("id")
      .eq("participant_one", participantOne)
      .eq("participant_two", participantTwo)
      .maybeSingle();
    let conversationId = existing?.id as string | undefined;
    if (!conversationId) {
      const { data: created, error: createError } = await supabase
        .from("conversations")
        .insert({ participant_one: participantOne, participant_two: participantTwo })
        .select("id")
        .single();
      if (createError) {
        setError(createError.message);
        setBusyId(null);
        return;
      }
      conversationId = created.id as string;
    }
    const { error: sendError } = await supabase.from("messages").insert({
      conversation_id: conversationId,
      sender_id: me,
      body: link,
    });
    if (sendError) setError(sendError.message);
    else setNotice(`Sent to ${contact.name || contact.username}.`);
    setBusyId(null);
  };

  if (!isClient) return null;

  const blocked = sharePolicy === "nobody";
  return createPortal(
    <div className="fixed inset-0 z-[230] flex items-end bg-black/45 lg:left-auto lg:w-[min(28rem,42vw)] lg:items-stretch lg:border-l lg:border-white/10" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label="Share post" className="max-h-[78dvh] w-full overflow-y-auto rounded-t-3xl border border-white/10 bg-[#141028] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-white shadow-2xl lg:h-dvh lg:max-h-dvh lg:rounded-none">
        <header className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">Share post</h2>
          <button type="button" onClick={onClose} aria-label="Close share" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10"><X className="h-5 w-5" /></button>
        </header>
        {blocked ? <p role="alert" className="rounded-xl border border-amber-300/20 bg-amber-400/10 p-3 text-sm text-amber-100">The owner has disabled sharing for this post.</p> : (
          <>
            {error ? <p role="alert" className="mb-3 rounded-lg border border-pink-400/20 bg-pink-400/10 p-3 text-sm text-pink-100">{error}</p> : null}
            {notice ? <p role="status" className="mb-3 rounded-lg border border-violet-300/15 bg-violet-500/10 p-3 text-sm text-violet-200">{notice}</p> : null}
            <div className="mb-4 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => void copy()} className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/10 px-3 text-sm"><Copy className="h-4 w-4" />Copy link</button>
              <button type="button" onClick={() => void nativeShare()} className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/10 px-3 text-sm"><Share2 className="h-4 w-4" />Device share</button>
            </div>
            {sharePolicy === "followers" ? <p className="mb-3 text-xs text-[#b5afcf]">This link is intended for followers.</p> : null}
            {me ? (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-[#b5afcf]">Maestra contacts</h3>
                {contacts.length ? <div className="space-y-2">{contacts.map((contact) => (
                  <button key={contact.id} type="button" disabled={busyId === contact.id} onClick={() => void sendToContact(contact)} className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-white/[0.08] px-3 text-left disabled:opacity-60">
                    <Avatar p={{ username: contact.username, name: contact.name, avatar_url: contact.avatar_url }} size="h-10 w-10" />
                    <span className="min-w-0 flex-1 truncate text-sm">{contact.name || contact.username}</span>
                    {busyId === contact.id ? <span className="text-xs text-violet-200">Sending…</span> : <Send className="h-4 w-4 text-violet-300" />}
                  </button>
                ))}</div> : <p className="rounded-xl border border-white/[0.08] px-3 py-6 text-center text-xs text-[#b5afcf]">No followed people available yet.</p>}
              </section>
            ) : <p className="text-xs text-[#b5afcf]">Log in to send this post to Maestra contacts.</p>}
          </>
        )}
      </section>
    </div>,
    document.body,
  );
}
