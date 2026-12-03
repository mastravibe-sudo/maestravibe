"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Bookmark, ChevronDown, ChevronUp, Disc3, Flame, MessageCircle, Share2, Volume2, VolumeX, X } from "lucide-react";
import { useOverlayHistory } from "@/lib/useOverlayHistory";
import { activateVideo, deactivateVideo } from "@/lib/activeVideo";
import { Avatar, mediaOf, type Row } from "@/components/postUtils";


const rail = "flex h-12 min-w-12 flex-col items-center justify-center gap-0.5 rounded-full bg-black/40 px-2 text-xs text-white active:scale-95";

type LikeOverride = { liked: boolean; delta: number; kind: string };

function ShortsViewer({ rows, me, initialId, initialIndex, onClose, onVibe, onOpen, onShare, onWatch, onNearEnd, loadingMore, hasMore, inline = false, onFollow, onSave, followingIds = [], pendingFollowIds = [], likeOverrides = {}, likePopId, onTabChange }: {
  rows: Row[];
  me: string | null;
  initialId?: string | null;
  initialIndex?: number;
  onClose: () => void;
  onVibe: (row: Row) => void;
  onOpen: (row: Row) => void;
  onShare: (row: Row) => void;
  onWatch: (id: string) => void;
  onNearEnd?: () => void;
  loadingMore?: boolean;
  hasMore?: boolean;
  inline?: boolean;
  onFollow?: (row: Row) => void;
  onSave?: (row: Row) => void;
  followingIds?: string[];
  pendingFollowIds?: string[];
  likeOverrides?: Record<string, LikeOverride>;
  likePopId?: string | null;
  onTabChange?: (tab: "For You" | "Following") => void;
}) {
  useOverlayHistory(onClose, !inline);
  const [muted, setMuted] = useState(inline);
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, initialIndex ?? rows.findIndex((row) => row.id === initialId)));
  const [pausedId, setPausedId] = useState<string | null>(null);
  const [heartBurstSlot, setHeartBurstSlot] = useState<number | null>(null);
  const playableRows = useMemo(() => {
    if (!rows.length) return [];
    const minimumLength = Math.max(5, rows.length);
    return Array.from({ length: minimumLength }, (_, index) => ({
      row: rows[index % rows.length],
      slot: index,
    }));
  }, [rows]);
  const videos = useRef<Record<number, HTMLVideoElement | null>>({});
  const container = useRef<HTMLDivElement>(null);
  const startTouch = useRef<{ x: number; y: number } | null>(null);
  const activeIndexRef = useRef(activeIndex);
  const watchedRef = useRef(onWatch);
  const nearEndRef = useRef(onNearEnd);
  const manuallyPaused = useRef(new Set<string>());
  const wheelLocked = useRef(false);
  const wheelTimer = useRef<number | null>(null);
  const lastVideoTap = useRef<{ id: string; at: number } | null>(null);
  const heartBurstTimer = useRef<number | null>(null);
  const initialIdApplied = useRef(false);
  const pendingNextRowId = useRef<string | null>(null);
  const previousPlayableRows = useRef(playableRows);
  const holdTimer = useRef<number | null>(null);
  const holdMoved = useRef(false);
  const holdStarted = useRef(false);
  const suppressClick = useRef(false);
  const [speedHint, setSpeedHint] = useState(false);
  const [soundNotice, setSoundNotice] = useState(false);
  const [expandedCaptions, setExpandedCaptions] = useState<string[]>([]);

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  useEffect(() => {
    watchedRef.current = onWatch;
  }, [onWatch]);

  useEffect(() => {
    nearEndRef.current = onNearEnd;
  }, [onNearEnd]);

  const goTo = useCallback((index: number) => {
    const element = container.current;
    if (!element || !playableRows.length) return;
    const target = (index + playableRows.length) % playableRows.length;
    if (target === activeIndexRef.current) return;
    activeIndexRef.current = target;
    setActiveIndex(target);
    element.scrollTo({ top: target * element.clientHeight, behavior: "smooth" });
  }, [playableRows.length]);

  useEffect(() => {
    if (inline) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowDown") goTo(activeIndexRef.current + 1);
      if (event.key === "ArrowUp") goTo(activeIndexRef.current - 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goTo, inline, onClose]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    if (!inline) document.body.style.overflow = "hidden";
    const element = container.current;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (Math.abs(event.deltaY) < 10 || wheelLocked.current) return;
      wheelLocked.current = true;
      goTo(activeIndexRef.current + (event.deltaY > 0 ? 1 : -1));
      if (wheelTimer.current !== null) window.clearTimeout(wheelTimer.current);
      wheelTimer.current = window.setTimeout(() => {
        wheelLocked.current = false;
        wheelTimer.current = null;
      }, 180);
    };
    element?.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      element?.removeEventListener("wheel", onWheel);
      Object.values(videos.current).forEach((video) => {
        if (!video) return;
        video.pause();
        deactivateVideo(video);
      });
      if (wheelTimer.current !== null) window.clearTimeout(wheelTimer.current);
      if (heartBurstTimer.current !== null) window.clearTimeout(heartBurstTimer.current);
      if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
      if (!inline) document.body.style.overflow = previousOverflow;
    };
  }, [goTo, inline]);

  useEffect(() => {
    if (!playableRows.length) {
      if (hasMore && !loadingMore) nearEndRef.current?.();
      return;
    }

    const requestedIndex = !initialIdApplied.current
      ? initialIndex ?? (initialId ? playableRows.findIndex(({ row }) => row.id === initialId) : -1)
      : -1;
    const previousRowId = previousPlayableRows.current[activeIndexRef.current]?.row.id;
    const pendingRowId = pendingNextRowId.current;
    const targetRowId = pendingRowId ?? previousRowId;
    const matchingIndices = targetRowId
      ? playableRows.flatMap(({ row }, index) => row.id === targetRowId ? [index] : [])
      : [];
    const nearestIndex = matchingIndices.reduce((nearest, index) =>
      Math.abs(index - activeIndexRef.current) < Math.abs(nearest - activeIndexRef.current) ? index : nearest,
    matchingIndices[0] ?? 0);
    const nextIndex = requestedIndex >= 0
      ? requestedIndex
      : matchingIndices.length
        ? nearestIndex
        : Math.min(activeIndexRef.current, playableRows.length - 1);
    initialIdApplied.current = true;
    pendingNextRowId.current = null;
    previousPlayableRows.current = playableRows;
    activeIndexRef.current = nextIndex;
    setActiveIndex(nextIndex);
    const element = container.current;
    if (element) element.scrollTo({ top: nextIndex * element.clientHeight, behavior: "auto" });
  }, [hasMore, initialId, initialIndex, loadingMore, playableRows]);

  useEffect(() => {
    const activeVideo = videos.current[activeIndex];
    Object.entries(videos.current).forEach(([slot, video]) => {
      if (!video) return;
      if (Number(slot) !== activeIndex) {
        video.pause();
        deactivateVideo(video);
      }
    });
    if (!activeVideo || manuallyPaused.current.has(activeVideo.dataset.postId ?? "")) return;
    activateVideo(activeVideo);
    void activeVideo.play().catch(() => undefined);
    setPausedId(null);
  }, [activeIndex, playableRows]);

  useEffect(() => {
    if (activeIndex >= Math.max(0, rows.length - 3) && hasMore && !loadingMore) nearEndRef.current?.();
  }, [activeIndex, hasMore, loadingMore, playableRows.length, rows.length]);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const resize = () => element.scrollTo({ top: activeIndexRef.current * element.clientHeight, behavior: "auto" });
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  const onTouchStart = (event: React.TouchEvent) => {
    const touch = event.touches[0];
    startTouch.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
  };
  const onTouchMove = (event: React.TouchEvent) => {
    if (!startTouch.current) return;
    const touch = event.touches[0];
    if (!touch) return;
    const dx = Math.abs(touch.clientX - startTouch.current.x);
    const dy = Math.abs(touch.clientY - startTouch.current.y);
    if (dx > 10 && dx > dy) holdMoved.current = true;
  };
  const onTouchEnd = (event: React.TouchEvent) => {
    const start = startTouch.current;
    const touch = event.changedTouches[0];
    startTouch.current = null;
    if (!start || !touch) return;
    const deltaY = start.y - touch.clientY;
    const deltaX = start.x - touch.clientX;
    if (Math.abs(deltaX) > 100 && Math.abs(deltaX) > Math.abs(deltaY) * 1.25) {
      onTabChange?.(deltaX > 0 ? "Following" : "For You");
      return;
    }
    if (Math.abs(deltaY) >= 40) goTo(activeIndexRef.current + (deltaY > 0 ? 1 : -1));
  };

  const togglePlayback = () => {
    const video = videos.current[activeIndexRef.current];
    if (!video) return;
    const rowId = video.dataset.postId ?? "";
    video.muted = false;
    setMuted(false);
    if (video.paused) {
      manuallyPaused.current.delete(rowId);
      activateVideo(video);
      void video.play().catch(() => undefined);
      setPausedId(null);
    } else {
      manuallyPaused.current.add(rowId);
      video.pause();
      setPausedId(rowId);
      window.setTimeout(() => setPausedId((current) => current === rowId ? null : current), 700);
    }
  };

  const startHold = (event: React.PointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("button,a,input,select")) return;
    holdMoved.current = false;
    holdStarted.current = false;
    suppressClick.current = false;
    holdTimer.current = window.setTimeout(() => {
      if (holdMoved.current) return;
      const video = videos.current[activeIndexRef.current];
      if (!video) return;
      holdStarted.current = true;
      suppressClick.current = true;
      video.playbackRate = 2;
      setSpeedHint(true);
    }, 420);
  };

  const moveHold = (event: React.PointerEvent<HTMLElement>) => {
    if (holdTimer.current === null) return;
    if (event.movementX || event.movementY) {
      holdMoved.current = true;
    }
  };

  const endHold = () => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    const video = videos.current[activeIndexRef.current];
    if (holdStarted.current && video) {
      video.playbackRate = 1;
    }
    holdStarted.current = false;
    setSpeedHint(false);
  };

  const handleVideoTap = (row: Row, slot: number, tapTime: number) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const now = tapTime;
    const previousTap = lastVideoTap.current;
    if (previousTap?.id === row.id && now - previousTap.at < 320) {
      lastVideoTap.current = null;
      const activeVideo = videos.current[activeIndexRef.current];
      if (activeVideo?.paused && manuallyPaused.current.has(row.id)) {
        manuallyPaused.current.delete(row.id);
        activateVideo(activeVideo);
        void activeVideo.play().catch(() => undefined);
        setPausedId(null);
      }
      const liked = likeOverrides[row.id]?.liked ?? (!!me && row.vibes.some((vibe) => vibe.user_id === me));
      if (!liked) onVibe(row);
      setHeartBurstSlot(slot);
      if (heartBurstTimer.current !== null) window.clearTimeout(heartBurstTimer.current);
      heartBurstTimer.current = window.setTimeout(() => setHeartBurstSlot(null), 520);
      return;
    }
    lastVideoTap.current = { id: row.id, at: now };
    togglePlayback();
  };

  return (
    <div className={inline ? "relative h-[calc(100dvh-7.5rem)] min-h-[400px] overflow-hidden bg-black sm:h-[min(78dvh,900px)]" : "fixed inset-0 z-[55] bg-black"} role="dialog" aria-modal={!inline || undefined} aria-label="Shorts">
      {!inline ? <button onClick={onClose} aria-label="Close shorts" className="absolute left-3 top-3 z-20 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white"><X className="h-6 w-6" /></button> : null}
      {rows.length === 0 ? (
        <p className="flex h-full items-center justify-center text-white/70">
          {loadingMore || hasMore ? "Loading videos…" : "No videos yet. Post the first one!"}
        </p>
      ) : (
        <div
          ref={container}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onScroll={(event) => {
            const element = event.currentTarget;
            const sections = [...element.querySelectorAll<HTMLElement>("section[data-short-slot]")];
            const viewport = element.getBoundingClientRect();
            let bestIndex = activeIndexRef.current;
            let bestRatio = 0;
            sections.forEach((section) => {
              const rect = section.getBoundingClientRect();
              const visible = Math.max(0, Math.min(rect.bottom, viewport.bottom) - Math.max(rect.top, viewport.top));
              const ratio = visible / Math.max(1, rect.height);
              if (ratio > bestRatio) {
                bestRatio = ratio;
                bestIndex = Number(section.dataset.shortSlot ?? 0);
              }
            });
            if (bestRatio >= 0.6 && bestIndex !== activeIndexRef.current) goTo(bestIndex);
          }}
          className={`h-full snap-y snap-mandatory overflow-y-scroll overscroll-contain touch-pan-y ${inline ? "" : "h-dvh"}`}
        >
          {playableRows.map(({ row, slot }) => {
            const shown = row.original ?? row;
            const media = mediaOf(shown)[0];
            const loopDistance = Math.abs(slot - activeIndex);
            const nearby = loopDistance <= 1;
            const liked = likeOverrides[row.id]?.liked ?? (!!me && row.vibes.some((vibe) => vibe.user_id === me));
            const vibeCount = Math.max(0, row.vibes.length + (likeOverrides[row.id]?.delta ?? 0));
            const isFollowing = followingIds.includes(row.user_id);
            const showFollow = !!onFollow && !isFollowing && row.user_id !== me;
            const saved = !!me && row.saves.some((x) => x.user_id === me);
            return (
              <section
                key={`${row.id}:${slot}`}
                data-short-slot={slot}
                onPointerDown={startHold}
                onPointerMove={moveHold}
                onPointerUp={endHold}
                onPointerCancel={endHold}
                onContextMenu={(event) => {
                  event.preventDefault();
                  endHold();
                }}
                style={{ scrollSnapStop: "always", contentVisibility: "auto", containIntrinsicSize: "auto 100dvh" }}
                className="relative h-full min-h-0 w-full snap-start overflow-hidden bg-[#06040e]"
              >
                {media?.type === "image" || media?.type === "video" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={media.type === "video" ? (media.poster ?? media.thumbnail ?? "") : media.url} alt="" aria-hidden="true" className={`absolute inset-0 h-full w-full object-cover blur-2xl scale-110 opacity-25 ${media.type === "video" && !(media.poster || media.thumbnail) ? "hidden" : ""}`} />
                ) : null}
                {media?.type === "video" && nearby ? (
                  <video
                    ref={(element) => { videos.current[slot] = element; }}
                    data-post-id={shown.id}
                    src={media.url}
                    poster={media.poster ?? media.thumbnail}
                    muted={muted}
                    playsInline
                    preload={slot === activeIndex ? "auto" : slot === activeIndex + 1 || slot === activeIndex - 1 ? "metadata" : "none"}
                    onPlay={(event) => {
                      if (slot !== activeIndexRef.current) {
                        event.currentTarget.pause();
                        return;
                      }
                      activateVideo(event.currentTarget);
                    }}
                    onEnded={() => {
                      watchedRef.current(shown.id);
                      pendingNextRowId.current = playableRows[(activeIndexRef.current + 1) % playableRows.length]?.row.id ?? null;
                      goTo(activeIndexRef.current + 1);
                      window.setTimeout(() => {
                        pendingNextRowId.current = null;
                      }, 250);
                    }}
                    onClick={(event) => handleVideoTap(row, slot, event.timeStamp)}
                    className={`relative z-[1] h-full w-full ${media.width && media.height && media.width >= media.height ? "object-contain" : "object-cover"}`}
                  />
                ) : media?.type === "video" ? (
                  media.poster || media.thumbnail ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={media.poster ?? media.thumbnail} alt="" loading="lazy" className="relative z-[1] h-full w-full object-cover" />
                  ) : <div className="h-full w-full bg-black" />
                ) : media ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={media.url} alt={shown.title || row.body || "Post"} loading="lazy" className={`relative z-[1] h-full w-full ${media.width && media.height && media.width >= media.height ? "object-contain" : "object-cover"}`} />
                ) : null}
                {heartBurstSlot === slot ? <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[2] flex items-center justify-center"><Flame className="h-28 w-28 scale-110 fill-pink-400 text-pink-200 drop-shadow-[0_0_24px_rgba(236,72,153,0.8)] transition-transform duration-300" /></div> : null}
                {pausedId === row.id ? <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center"><span className="rounded-full bg-black/55 p-5 text-3xl text-white">▶</span></div> : null}
                {speedHint && slot === activeIndex ? <div role="status" className="pointer-events-none absolute left-1/2 top-[calc(env(safe-area-inset-top)+4.75rem)] z-[5] -translate-x-1/2 rounded-full border border-white/20 bg-black/60 px-4 py-2 text-sm font-bold text-white backdrop-blur">2x</div> : null}
                <div className="absolute bottom-[calc(var(--mv-bottom-nav-height)+env(safe-area-inset-bottom)+0.75rem)] right-3 z-[3] flex flex-col items-center gap-2 md:bottom-6">
                  <div className="relative mb-1 h-12 w-12">
                    <Link href={`/${row.profiles.username}`} aria-label={`Open @${row.profiles.username}`} className="flex h-12 w-12 items-center justify-center rounded-full border border-white/50 bg-black/35"><Avatar p={row.profiles} size="h-11 w-11" /></Link>
                    {showFollow || isFollowing ? <button type="button" disabled={pendingFollowIds.includes(row.user_id)} onClick={() => onFollow?.(row)} aria-label={`${isFollowing ? "Unfollow" : "Follow"} @${row.profiles.username}`} className="absolute -bottom-1 left-1/2 flex h-6 min-w-6 -translate-x-1/2 items-center justify-center rounded-full border border-white/20 bg-linear-to-r from-[#7c3aed] to-[#2563eb] px-1 text-[10px] font-bold text-white disabled:opacity-60">{pendingFollowIds.includes(row.user_id) ? "…" : isFollowing ? "✓" : "+"}</button> : null}
                  </div>
                  <button onClick={() => onVibe(row)} aria-label={row.type === "struggle" ? "Support" : "Vibe"} className={`${rail} transition-transform duration-200 active:scale-125 ${likePopId === row.id ? "scale-125" : ""} ${liked ? "text-pink-300" : ""}`}><Flame className={`h-6 w-6 ${liked ? "fill-current text-pink-400" : ""}`} />{vibeCount}</button>
                  <button onClick={() => onOpen(row)} aria-label="Open comments" className={`${rail} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300`}><MessageCircle className="h-6 w-6" />{row.comments.length}</button>
                  {onSave ? <button onClick={() => onSave(row)} aria-label={saved ? "Remove saved post" : "Save post"} className={`${rail} ${saved ? "text-yellow-300" : ""}`}><Bookmark className={`h-6 w-6 ${saved ? "fill-current" : ""}`} />Save</button> : null}
                  <button onClick={() => onShare(row)} aria-label="Share" className={rail}><Share2 className="h-6 w-6" />Share</button>
                  <button type="button" onClick={() => { const video = videos.current[slot]; if (!video) return; video.muted = !video.muted; setMuted(video.muted); }} aria-label={muted ? "Unmute" : "Mute"} className={rail}>{muted ? <VolumeX className="h-6 w-6" /> : <Volume2 className="h-6 w-6" />}{muted ? "Mute" : "Sound"}</button>
                  <button type="button" onClick={() => setSoundNotice(true)} aria-label="Sound details" className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/40 text-violet-200"><Disc3 className="h-5 w-5" /></button>
                </div>
                <div className="absolute bottom-[calc(var(--mv-bottom-nav-height)+env(safe-area-inset-bottom)+0.75rem)] left-3 right-24 z-[3] text-white md:bottom-6">
                  <div className="mb-2 flex items-center gap-2"><Link href={`/${row.profiles.username}`} className="truncate font-semibold drop-shadow">@{row.profiles.username}</Link>{showFollow || isFollowing ? <button disabled={pendingFollowIds.includes(row.user_id)} onClick={() => onFollow?.(row)} className="min-h-11 rounded-full border border-white/70 px-3 text-xs font-semibold backdrop-blur disabled:opacity-60">{pendingFollowIds.includes(row.user_id) ? "…" : isFollowing ? "Following" : "Follow"}</button> : null}</div>
                  {shown.title ? <p className="font-bold drop-shadow">{shown.title}</p> : null}
                  {row.body ? (
                    <button type="button" onClick={() => setExpandedCaptions((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id])} className="block max-w-full text-left">
                      <p className={`rounded-lg bg-gradient-to-r from-black/55 to-transparent px-2 py-1 text-sm leading-snug text-white ${expandedCaptions.includes(row.id) ? "whitespace-pre-wrap" : "line-clamp-2"}`}>{row.body}</p>
                      {row.body.length > 90 ? <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-black/50 px-2 py-1 text-[10px] text-white/90">{expandedCaptions.includes(row.id) ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}{expandedCaptions.includes(row.id) ? "Less" : "More"}</span> : null}
                    </button>
                  ) : null}
                  {row.tags?.length ? <p className="mt-1 line-clamp-1 text-xs text-white drop-shadow">{row.tags.map((tag) => `#${tag}`).join(" ")}</p> : null}
                  {row.location ? <p className="mt-1 text-xs text-white/85 drop-shadow">{row.location}</p> : null}
                  <p className="mt-1 text-xs text-white/80">Original sound · MaestraVibe</p>
                </div>
                {soundNotice ? (
                  <div role="status" className="absolute bottom-24 left-1/2 z-[8] w-[min(18rem,calc(100%-2rem))] -translate-x-1/2 rounded-xl border border-white/15 bg-black/75 px-4 py-3 text-center text-xs text-white backdrop-blur">
                    <p>Sound details unavailable for this post.</p>
                    <button type="button" onClick={() => setSoundNotice(false)} className="mt-2 min-h-11 rounded-lg border border-white/15 px-4 text-xs font-semibold">Close</button>
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default memo(ShortsViewer);


