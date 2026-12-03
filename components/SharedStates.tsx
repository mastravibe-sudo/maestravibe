"use client";

import { useSyncExternalStore } from "react";

export function SharedSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="space-y-3">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="h-20 animate-pulse rounded-xl border border-white/[0.08] bg-[#141028] motion-reduce:animate-none" />
      ))}
    </div>
  );
}

export function SharedEmpty({
  title,
  detail,
  action,
}: {
  title: string;
  detail?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#110f2e] px-4 py-8 text-center">
      <p className="text-sm font-semibold text-[#f4f2ff]">{title}</p>
      {detail ? <p className="mt-1 text-xs text-[#aaa5c7]">{detail}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function SharedError({
  title = "Could not load this content.",
  detail,
  onRetry,
}: {
  title?: string;
  detail?: string;
  onRetry?: () => void;
}) {
  return (
    <div role="alert" className="rounded-xl border border-pink-400/20 bg-pink-400/10 px-4 py-4">
      <p className="text-sm font-semibold text-pink-100">{title}</p>
      {detail ? <p className="mt-1 break-words text-xs text-pink-100/75">{detail}</p> : null}
      {onRetry ? (
        <button type="button" onClick={onRetry} className="mt-3 min-h-11 rounded-lg border border-pink-200/20 px-4 text-sm font-semibold text-pink-100 hover:bg-pink-400/10">
          Retry
        </button>
      ) : null}
    </div>
  );
}

function subscribeOnline(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function isOnline() {
  return navigator.onLine;
}

export function OfflineBanner() {
  const online = useSyncExternalStore(subscribeOnline, isOnline, () => true);
  if (online) return null;
  return (
    <p role="status" className="fixed left-1/2 top-16 z-[180] -translate-x-1/2 rounded-full border border-amber-300/20 bg-[#241a16] px-4 py-2 text-xs font-semibold text-amber-100 shadow-lg">
      You are offline. Some saved content may still be available.
    </p>
  );
}
