"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";

// Counts a view after 3 seconds of playback (once per video per session).
export default function ViewTracker() {
  useEffect(() => {
    const seen = new Set<string>();
    const onTime = (event: Event) => {
      const video = event.target as HTMLVideoElement;
      const id = video.dataset?.postId;
      if (!id || seen.has(id) || video.currentTime < Math.min(3, video.duration * 0.9)) return;
      seen.add(id);
      void createClient().rpc("record_post_view", { p_post: id }).then(() => undefined);
    };
    document.addEventListener("timeupdate", onTime, true);
    return () => document.removeEventListener("timeupdate", onTime, true);
  }, []);
  return null;
}
