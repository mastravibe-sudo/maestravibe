"use client";

import { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { subscribeToWebPush } from "@/lib/push/subscribe";

const SNOOZE_KEY = "mv-push-snooze-until";

export default function PushPromptItem() {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;
    if (Notification.permission === "denied") return;
    const until = Number(window.localStorage.getItem(SNOOZE_KEY) ?? 0);
    if (until > Date.now()) return;
    navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => { if (!cancelled && !subscription) setShow(true); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  const enable = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const result = await subscribeToWebPush();
      if (result.permission === "granted") setShow(false);
      else setMessage("Browser settings mein notifications allow karein.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not enable notifications.");
    } finally {
      setBusy(false);
    }
  };

  const later = () => {
    window.localStorage.setItem(SNOOZE_KEY, String(Date.now() + 3 * 24 * 60 * 60 * 1000));
    setShow(false);
  };

  if (!show) return null;

  return (
    <div className="rounded-xl border border-violet-400/30 bg-violet-500/10 p-3">
      <button type="button" disabled={busy} onClick={() => void enable()} className="flex min-h-11 w-full items-center gap-3 rounded-lg px-1 text-left text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-50">
        <Bell className="h-5 w-5 text-violet-300" />
        {busy ? "Working..." : "Notifications on karein"}
      </button>
      {message ? <p role="status" className="mt-1 text-xs text-blue-200">{message}</p> : null}
      <button type="button" onClick={later} className="mt-1 px-1 text-xs text-zinc-400 hover:text-white">Baad mein</button>
    </div>
  );
}