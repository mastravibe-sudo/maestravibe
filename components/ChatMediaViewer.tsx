"use client";

import { X } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useOverlayHistory } from "@/lib/useOverlayHistory";

const subscribeMounted = () => () => undefined;
const getMountedSnapshot = () => true;
const getServerMountedSnapshot = () => false;

export default function ChatMediaViewer({
  src,
  type,
  label,
  onClose,
}: {
  src: string;
  type: "image" | "video";
  label: string;
  onClose: () => void;
}) {
  const mounted = useSyncExternalStore(subscribeMounted, getMountedSnapshot, getServerMountedSnapshot);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useOverlayHistory(onClose, mounted);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      opener?.focus();
    };
  }, [mounted, onClose]);

  useEffect(() => {
    if (mounted) closeButtonRef.current?.focus();
  }, [mounted]);

  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[260] flex items-center justify-center bg-black/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))]">
      <section role="dialog" aria-modal="true" aria-label={label} className="relative flex h-full w-full items-center justify-center">
        <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          aria-label="Close media viewer"
          className="absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
        >
          <X className="h-5 w-5" />
        </button>
        {type === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={label} className="max-h-full max-w-full object-contain" />
        ) : (
          <video src={src} controls playsInline autoPlay className="max-h-full max-w-full" aria-label={label} />
        )}
      </section>
    </div>,
    document.body
  );
}
