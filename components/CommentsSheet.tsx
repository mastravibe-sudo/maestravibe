"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Flag, MoreHorizontal, Pin, Send, Smile, Sticker, ThumbsUp, X } from "lucide-react";
import { EMOJIS, STICKERS, stickerOf, stickerToken } from "@/lib/stickers";
import { useOverlayHistory } from "@/lib/useOverlayHistory";
import { Avatar, ago, type Row } from "@/components/postUtils";

type Props = {
  row: Row;
  me: string | null;
  onClose: () => void;
  onComment: (body: string, parentId?: string) => void | Promise<void>;
  onLikeComment?: (commentId: string, liked: boolean) => Promise<void>;
  onPinComment?: (commentId: string, pinned: boolean) => Promise<void>;
  onReportComment?: (commentId: string, reason: string) => Promise<void>;
  onBlockUser?: (userId: string) => Promise<void>;
};

const subscribeNoop = () => () => undefined;

/**
 * Bottom-sheet comments panel. Rendered through a portal on document.body so
 * it always sits above the bottom navigation and any ancestor stacking context.
 * Used by PostViewer and by the For You / Shorts comment button.
 */
export default function CommentsSheet({ row, me, onClose, onComment, onLikeComment, onPinComment, onReportComment, onBlockUser }: Props) {
  const isClient = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const draftKey = `mv-comment-draft:${me ?? "guest"}:${row.id}`;
  const [draft, setDraft] = useState(() => {
    if (typeof window === "undefined") return "";
    try {
      return window.localStorage.getItem(draftKey) ?? "";
    } catch {
      return "";
    }
  });
  const [tray, setTray] = useState<"emoji" | "sticker" | null>(null);
  const [sort, setSort] = useState<"top" | "newest">("top");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const sendingRef = useRef(false);
  const closed = row.comments_closed || row.comment_policy === "off";
  const isOwner = me === row.user_id;
  const comments = useMemo(() => [...row.comments].sort((a, b) => {
    if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
    if (sort === "top") {
      const diff = (b.comment_likes?.length ?? 0) - (a.comment_likes?.length ?? 0);
      if (diff) return diff;
    }
    return sort === "newest" ? b.created_at.localeCompare(a.created_at) : a.created_at.localeCompare(b.created_at);
  }), [row.comments, sort]);

  // Android back / browser back closes the sheet instead of leaving the screen.
  useOverlayHistory(onClose);


  useEffect(() => {
    // Capture phase + stopImmediatePropagation so a parent PostViewer's Escape
    // handler does not also close the whole viewer.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const updateDraft = (value: string) => {
    setDraft(value);
    try {
      localStorage.setItem(draftKey, value);
    } catch {
      // Draft remains available for this mounted session.
    }
  };

  const send = async (stickerBody?: string) => {
    const body = (stickerBody ?? draft).trim();
    if (!body || closed || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    try {
      await onComment(body, replyTo ?? undefined);
      setDraft("");
      setReplyTo(null);
      setTray(null);
      try {
        localStorage.removeItem(draftKey);
      } catch {
        // Ignore storage cleanup failures.
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  if (!isClient) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[230] flex items-end bg-black/45 lg:left-auto lg:w-[min(28rem,42vw)] lg:items-stretch lg:border-l lg:border-white/10"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Comments"
        className="flex max-h-[78dvh] w-full flex-col rounded-t-3xl border border-white/10 bg-[#141028] pb-[max(0.75rem,env(safe-area-inset-bottom))] text-white shadow-2xl lg:h-dvh lg:max-h-dvh lg:rounded-none lg:pb-3"
      >
        <header className="flex min-h-14 shrink-0 items-center justify-between border-b border-white/10 px-4">
          <h2 className="text-sm font-semibold">Comments <span className="text-white/55">{comments.length}</span></h2>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setSort("top")} className={`min-h-11 rounded-full px-3 text-xs ${sort === "top" ? "bg-violet-500 text-white" : "text-[#c9c4e8]"}`}>Top</button>
            <button type="button" onClick={() => setSort("newest")} className={`min-h-11 rounded-full px-3 text-xs ${sort === "newest" ? "bg-violet-500 text-white" : "text-[#c9c4e8]"}`}>Newest</button>
            <button onClick={onClose} aria-label="Close comments" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10"><X className="h-5 w-5" /></button>
          </div>
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {comments.length === 0 ? <p className="py-8 text-center text-sm text-[#a8a2c9]">No comments yet.</p> : comments.filter((comment) => !comment.parent_id).map((comment) => {
            const sticker = stickerOf(comment.body);
            const liked = !!me && (comment.comment_likes?.some((like) => like.user_id === me));
            const replies = comments.filter((reply) => reply.parent_id === comment.id);
            return (
              <article key={comment.id} className="space-y-2">
                <div className="flex gap-2">
                  <Link href={`/${comment.profiles.username}`}><Avatar p={comment.profiles} size="h-9 w-9" /></Link>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold">{comment.profiles.name || comment.profiles.username} {comment.pinned ? <Pin className="inline h-3 w-3 text-violet-300" aria-label="Pinned" /> : null} <span className="font-normal text-[#a8a2c9]">{ago(comment.created_at)}</span></p>
                    {sticker ? <img src={sticker.src} alt={sticker.label} className="mt-1 h-16 w-16" /> : <p className="whitespace-pre-wrap break-words text-sm text-[#d8d3f5]">{comment.body}</p>}
                    <div className="mt-1 flex items-center gap-1">
                      <button type="button" disabled={!me || !onLikeComment} onClick={() => void onLikeComment?.(comment.id, !liked)} className={`flex min-h-11 items-center gap-1 px-2 text-xs ${liked ? "text-pink-300" : "text-[#aaa5c7]"}`}><ThumbsUp className={`h-4 w-4 ${liked ? "fill-current" : ""}`} />{comment.comment_likes?.length ?? 0}</button>
                      <button type="button" disabled={!me} onClick={() => setReplyTo(comment.id)} className="min-h-11 px-2 text-xs text-[#aaa5c7]">Reply</button>
                      <button type="button" aria-label="Comment actions" onClick={() => setMenuId((current) => current === comment.id ? null : comment.id)} className="flex h-11 w-11 items-center justify-center text-[#aaa5c7]"><MoreHorizontal className="h-5 w-5" /></button>
                    </div>
                    {menuId === comment.id ? (
                      <div className="flex flex-wrap gap-2 rounded-xl border border-white/10 bg-[#1d1840] p-2">
                        {isOwner ? <button type="button" onClick={() => void onPinComment?.(comment.id, !comment.pinned)} className="min-h-11 rounded-lg px-3 text-xs"><Pin className="mr-1 inline h-4 w-4" />{comment.pinned ? "Unpin" : "Pin"}</button> : null}
                        <button type="button" onClick={() => { const reason = window.prompt("Why are you reporting this comment?", "spam"); if (reason) void onReportComment?.(comment.id, reason); setMenuId(null); }} className="min-h-11 rounded-lg px-3 text-xs text-amber-200"><Flag className="mr-1 inline h-4 w-4" />Report</button>
                        {comment.user_id !== me ? <button type="button" onClick={() => { if (window.confirm("Block this user? Their posts and comments will be hidden where supported.")) void onBlockUser?.(comment.user_id); setMenuId(null); }} className="min-h-11 rounded-lg px-3 text-xs text-pink-200">Block</button> : null}
                      </div>
                    ) : null}
                  </div>
                </div>
                {replies.map((reply) => {
                  const replyLiked = !!me && reply.comment_likes?.some((like) => like.user_id === me);
                  return (
                    <div key={reply.id} className="ml-11 flex gap-2 border-l border-white/10 pl-3">
                      <Link href={`/${reply.profiles.username}`}><Avatar p={reply.profiles} size="h-7 w-7" /></Link>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold">{reply.profiles.name || reply.profiles.username} <span className="font-normal text-[#a8a2c9]">{ago(reply.created_at)}</span></p>
                        {stickerOf(reply.body) ? <img src={stickerOf(reply.body)?.src} alt={stickerOf(reply.body)?.label} className="h-14 w-14" /> : <p className="whitespace-pre-wrap break-words text-sm text-[#d8d3f5]">{reply.body}</p>}
                        <button type="button" disabled={!me} onClick={() => void onLikeComment?.(reply.id, !replyLiked)} className={`mt-1 flex min-h-11 items-center gap-1 px-1 text-xs ${replyLiked ? "text-pink-300" : "text-[#aaa5c7]"}`}><ThumbsUp className={`h-4 w-4 ${replyLiked ? "fill-current" : ""}`} />{reply.comment_likes?.length ?? 0}</button>
                      </div>
                    </div>
                  );
                })}
              </article>
            );
          })}
        </div>
        {closed ? <p className="border-t border-white/10 p-4 text-sm text-[#a8a2c9]">Comments are turned off for this post.</p> : me ? (
          <footer className="shrink-0 border-t border-white/10 p-3">
            {replyTo ? <div className="mb-2 flex items-center justify-between rounded-lg bg-violet-500/10 px-3 py-2 text-xs text-violet-200"><span>Replying to comment</span><button type="button" onClick={() => setReplyTo(null)} className="min-h-11 px-2">Cancel</button></div> : null}
            {tray === "emoji" ? <div className="mb-2 grid max-h-28 grid-cols-8 gap-1 overflow-y-auto rounded-lg bg-[#1d1840] p-2 text-xl">{EMOJIS.map((emoji) => <button key={emoji} onClick={() => updateDraft(draft + emoji)} className="rounded hover:bg-white/10">{emoji}</button>)}</div> : null}
            {tray === "sticker" ? (
              <div className="mb-2 grid max-h-44 grid-cols-4 gap-2 overflow-y-auto rounded-lg bg-[#1d1840] p-2">
                {STICKERS.map((sticker) => (
                  <button key={sticker.id} onClick={() => void send(stickerToken(sticker.id))} className="rounded p-1 hover:bg-white/10" aria-label={sticker.label}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={sticker.src} alt="" className="h-12 w-12" />
                  </button>
                ))}
              </div>
            ) : null}
            <div className="flex items-center gap-1">
              <button onClick={() => setTray((current) => current === "emoji" ? null : "emoji")} aria-label="Emoji" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10"><Smile className="h-5 w-5" /></button>
              <button onClick={() => setTray((current) => current === "sticker" ? null : "sticker")} aria-label="Stickers" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10"><Sticker className="h-5 w-5" /></button>
              <input value={draft} onChange={(event) => updateDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder={replyTo ? "Add a reply..." : "Add a comment..."} className="min-w-0 flex-1 rounded-full bg-[#1d1840] px-4 py-3 text-sm outline-none placeholder:text-[#a8a2c9]" />
              <button onClick={() => void send()} disabled={sending || !draft.trim()} aria-label="Send comment" className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-r from-violet-600 via-fuchsia-500 to-blue-500 disabled:opacity-50"><Send className="h-4 w-4" /></button>
            </div>
          </footer>
        ) : <Link href="/login" className="m-3 block rounded-lg bg-gradient-to-r from-violet-600 via-fuchsia-500 to-blue-500 py-3 text-center text-sm font-semibold text-white">Log in to comment</Link>}
      </section>
    </div>,
    document.body,
  );
}