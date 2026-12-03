// path: maestra-vibe/components/PostComposer.tsx  (NEW file)
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Globe2, ImagePlus, MapPin, Scissors, Smile, Sparkles, Type, Video, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { generateAiSuggestions } from "@/lib/ai/generate";
import { MEDIA_LIMITS, compressImage, readVideoMeta, type VideoMeta } from "@/lib/media/compress";
import { EMOJIS } from "@/lib/stickers";
import { typeMeta } from "@/components/postMeta";
import type { Media } from "@/components/postUtils";
import type { PostType } from "@/lib/posts";
import { useOverlayHistory } from "@/lib/useOverlayHistory";
import { deletePostDraft, loadPostDraft, savePostDraft } from "@/lib/drafts";

const FILTERS = [
  { id: "none", name: "Original", css: "none" },
  { id: "vivid", name: "Vivid", css: "saturate(1.45) contrast(1.1)" },
  { id: "warm", name: "Warm", css: "sepia(0.25) saturate(1.3) hue-rotate(-10deg)" },
  { id: "cool", name: "Cool", css: "saturate(1.1) hue-rotate(15deg) brightness(1.05)" },
  { id: "bw", name: "B&W", css: "grayscale(1) contrast(1.1)" },
  { id: "fade", name: "Fade", css: "contrast(0.9) brightness(1.1) saturate(0.8)" },
  { id: "drama", name: "Drama", css: "contrast(1.3) brightness(0.9) saturate(1.1)" },
  { id: "vintage", name: "Vintage", css: "sepia(0.5) contrast(1.1) brightness(0.95)" },
  { id: "sunset", name: "Sunset", css: "sepia(0.3) saturate(1.6) hue-rotate(-20deg)" },
];
const ASPECTS = [{ id: "original", name: "Original", r: 0 }, { id: "1:1", name: "1:1", r: 1 }, { id: "4:5", name: "4:5", r: 0.8 }, { id: "16:9", name: "16:9", r: 16 / 9 }];
const MAX_SOURCE_BYTES = 300 * 1024 * 1024;
const input = "w-full rounded-xl border border-white/10 bg-[#07061a] px-3 py-2.5 text-sm text-[#f4f2ff] outline-none focus:border-violet-400";

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("Choose a valid image."));
    i.src = url;
  });
}

async function renderImage(file: File, filterCss: string, ratio: number): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const r = ratio || img.width / img.height;
    let sw = img.width, sh = img.height;
    if (sw / sh > r) sw = sh * r; else sh = sw / r;
    const k = Math.min(1, MEDIA_LIMITS.imageMaxEdge / Math.max(sw, sh));
    const c = document.createElement("canvas");
    c.width = Math.round(sw * k);
    c.height = Math.round(sh * k);
    const ctx = c.getContext("2d")!;
    if (filterCss !== "none") ctx.filter = filterCss;
    ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Could not prepare the image."))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Video ka chuna hua 30 second ka hissa chhoti size mein dobara record karta hai (real time mein chalta hai)

async function recordClip(
  file: File,
  start: number,
  filterCss: string,
  onProgress: (p: number) => void
): Promise<Blob> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");

  let audioContext: AudioContext | null = null;
  let animationFrame = 0;
  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;

  try {
    video.src = url;
    video.playsInline = true;
    video.preload = "auto";

    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(
        new Error("This video could not be read.")
      );
    });

    const duration = Math.min(
      MEDIA_LIMITS.videoMaxSeconds,
      video.duration - start
    );

    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error("Please select a valid video section.");
    }

    const maxBytes = MEDIA_LIMITS.videoMaxBytes;
    const targetTotalBps = Math.floor(
      (maxBytes * 0.88 * 8) / duration
    );

   const audioBps = 48_000;
const videoBps = Math.max(180_000, targetTotalBps - audioBps);

    // Use lower resolution when the available bitrate is limited.
    const shortEdge =
      videoBps >= 1_000_000 ? 750 :
      videoBps >= 700_000 ? 750 :
      750;

    const scale = Math.min(
      1,
      shortEdge / Math.min(video.videoWidth, video.videoHeight)
    );

    const width = Math.max(
      2,
      Math.round((video.videoWidth * scale) / 2) * 2
    );

    const height = Math.max(
      2,
      Math.round((video.videoHeight * scale) / 2) * 2
    );

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d");

    if (!context) {
      throw new Error("Could not prepare this video.");
    }

    if (filterCss !== "none") {
      context.filter = filterCss;
    }

stream = canvas.captureStream(20);

    audioContext = new AudioContext();

    const destination =
      audioContext.createMediaStreamDestination();

    const source =
      audioContext.createMediaElementSource(video);

    source.connect(destination);

    destination.stream.getAudioTracks().forEach((track) => {
      stream!.addTrack(track);
    });

    const mime = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
      "video/mp4",
      "video/webm",
    ].find((type) => MediaRecorder.isTypeSupported(type));

    if (!mime) {
      throw new Error(
        "This browser cannot prepare videos. Please use an updated Chrome, Edge, Firefox or Safari."
      );
    }

    recorder = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: videoBps,
      audioBitsPerSecond: audioBps,
    });

    const chunks: Blob[] = [];

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    await new Promise<void>((resolve, reject) => {
      video.onseeked = () => resolve();
      video.onerror = () => reject(
        new Error("Could not seek to the selected video section.")
      );
      video.currentTime = start;
    });

    await audioContext.resume();

    await new Promise<void>((resolve, reject) => {
      recorder!.onstop = () => resolve();
      recorder!.onerror = () => reject(
        new Error("Video recording failed.")
      );

      recorder!.start(1000);

      video.play().then(() => {
        const draw = () => {
          if (!video.paused && !video.ended) {
            context.drawImage(
              video,
              0,
              0,
              width,
              height
            );

            onProgress(
              Math.min(
                1,
                Math.max(0, (video.currentTime - start) / duration)
              )
            );

            animationFrame = requestAnimationFrame(draw);
          }
        };

        draw();

        const checkProgress = () => {
          if (
            video.currentTime - start >= duration ||
            video.ended
          ) {
            video.pause();
            cancelAnimationFrame(animationFrame);

            if (recorder?.state === "recording") {
              recorder.stop();
            }

            return;
          }

          if (recorder?.state === "recording") {
            setTimeout(checkProgress, 150);
          }
        };

        checkProgress();
      }).catch(reject);
    });

    const blob = new Blob(chunks, {
      type: mime.split(";")[0],
    });

    if (blob.size > maxBytes) {
      throw new Error(
        `This clip is ${(blob.size / 1048576).toFixed(2)} MB after processing. The maximum is 2.5 MB. Please select a shorter section.`
      );
    }

    onProgress(1);
    return blob;
  } finally {
    cancelAnimationFrame(animationFrame);

    if (recorder?.state === "recording") {
      recorder.stop();
    }

    stream?.getTracks().forEach((track) => track.stop());

    if (audioContext && audioContext.state !== "closed") {
      await audioContext.close();
    }

    video.pause();
    video.removeAttribute("src");
    video.load();

    URL.revokeObjectURL(url);
  }
}


async function upload(
  blob: Blob,
  purpose: "post" | "post-video",
  name: string,
  onProgress: (value: number) => void,
  signal: AbortSignal,
) {
  const form = new FormData();
  form.append("purpose", purpose);
  form.append("file", blob, name);
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      signal.removeEventListener("abort", abort);
      try {
        const out = JSON.parse(xhr.responseText) as { publicUrl?: string; error?: string };
        if (xhr.status >= 200 && xhr.status < 300 && out.publicUrl) resolve(out.publicUrl);
        else reject(new Error(out.error ?? "Upload failed."));
      } catch {
        reject(new Error("Upload returned an invalid response."));
      }
    };
    xhr.onerror = () => {
      signal.removeEventListener("abort", abort);
      reject(new Error("Upload failed. Check your connection and retry."));
    };
    xhr.onabort = () => {
      signal.removeEventListener("abort", abort);
      reject(new DOMException("Upload cancelled.", "AbortError"));
    };
    xhr.open("POST", "/api/upload");
    xhr.send(form);
  });
}

export default function PostComposer({ me, onClose, onPublished }: { me: string; onClose: () => void; onPublished: () => void }) {
  const [step, setStep] = useState<"media" | "edit" | "details">("details");
  const [composerTab, setComposerTab] = useState<"Post" | "Photo" | "Video" | "Achievement">("Post");
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<"image" | "video" | null>(null);
  const [preview, setPreview] = useState("");
  const [vmeta, setVmeta] = useState<VideoMeta | null>(null);
  const [filterId, setFilterId] = useState("none");
  const [aspect, setAspect] = useState("original");
  const [start, setStart] = useState(0);
  const [type, setType] = useState<PostType>("vibe");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [captionSuggestions, setCaptionSuggestions] = useState<string[]>([]);
  const [suggestingCaption, setSuggestingCaption] = useState(false);
  const [emoji, setEmoji] = useState(false);
  const [tagsText, setTagsText] = useState("");
  const [location, setLocation] = useState("");
  const [commentPolicy, setCommentPolicy] = useState("everyone");
  const [sharePolicy, setSharePolicy] = useState("everyone");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const uploadAbort = useRef<AbortController | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  const dirty = !!file || !!title.trim() || !!body.trim() || !!tagsText.trim() || !!location.trim();
  const requestClose = useCallback(() => {
    if (dirty && !window.confirm("You have unsaved changes. Close without publishing?")) return;
    onClose();
  }, [dirty, onClose]);
  useOverlayHistory(requestClose);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, requestClose]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        requestClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [requestClose]);

  const filterCss = FILTERS.find((f) => f.id === filterId)?.css ?? "none";
  const ratio = ASPECTS.find((a) => a.id === aspect)?.r ?? 0;
  const canFilter = typeof window !== "undefined" && "filter" in CanvasRenderingContext2D.prototype;

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => { if (videoRef.current && step === "edit") videoRef.current.currentTime = start; }, [start, step]);

  useEffect(() => {
    let active = true;
    void loadPostDraft(requestId).then((draft) => {
      if (!active || !draft) return;
      setTitle(draft.title);
      setBody(draft.body);
      setTagsText(draft.tagsText);
      setLocation(draft.location);
      setType(draft.type as PostType);
      setCommentPolicy(draft.commentPolicy);
      setSharePolicy(draft.sharePolicy);
      if (draft.file && draft.fileName) {
        const restored = new File([draft.file], draft.fileName, { type: draft.file.type });
        setFile(restored);
        setKind(draft.kind ?? null);
        setPreview(URL.createObjectURL(restored));
        setStep(draft.kind ? "edit" : "details");
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [requestId]);

  useEffect(() => {
    if (!dirty) return;
    const timer = window.setTimeout(() => {
      void savePostDraft({
        id: requestId,
        title,
        body,
        tagsText,
        location,
        type,
        commentPolicy,
        sharePolicy,
        file: file ?? undefined,
        fileName: file?.name,
        kind: kind ?? undefined,
        updatedAt: Date.now(),
      }).catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [body, commentPolicy, dirty, file, kind, location, requestId, sharePolicy, tagsText, title, type]);

  const pick = async (f: File | undefined, want: "image" | "video") => {
    if (!f) return;
    setError("");
    try {
      if (want === "image" && !f.type.startsWith("image/")) throw new Error("Choose a photo (JPG, PNG or WebP).");
      if (want === "video") {
        if (!f.type.startsWith("video/")) throw new Error("Choose a video file.");
        if (f.size > MAX_SOURCE_BYTES) throw new Error("This video is too large to prepare (300 MB max).");
        setVmeta(await readVideoMeta(f));
      }
      setFile(f);
      setKind(want);
      setComposerTab(want === "image" ? "Photo" : "Video");
      setStart(0);
      setPreview(URL.createObjectURL(f));
      setStep("edit");
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const publish = async () => {
    setBusy(true);
    setError("");
    setProgress(0);
    try {
      let media: Media[] = [];
      if (file && kind === "image") {
        setStatus("Optimising your photo...");
        const blob = await compressImage(await renderImage(file, canFilter ? filterCss : "none", ratio));
        uploadAbort.current = new AbortController();
        media = [{ type: "image", url: await upload(blob, "post", "photo.webp", (value) => setProgress(value), uploadAbort.current.signal), bytes: blob.size }];
      } else if (file && kind === "video") {
        const hasVideoEdits = start > 0 || (canFilter && filterId !== "none");

        const canUploadOriginal =
          file.type === "video/mp4" &&
          file.size <= MEDIA_LIMITS.videoMaxBytes &&
          vmeta !== null &&
          vmeta.duration <= MEDIA_LIMITS.videoMaxSeconds &&
          !hasVideoEdits;

        let clip: Blob;

        if (canUploadOriginal) {
          setStatus("Uploading original video without compression...");
          setProgress(1);
          clip = file;
        } else {
          setStatus("Preparing your clip. Keep this tab open...");
          clip = await recordClip(
            file,
            start,
            canFilter ? filterCss : "none",
            setProgress
          );
        }
if (clip.size > MEDIA_LIMITS.videoMaxBytes) {
  throw new Error(
    `This clip is ${(clip.size / 1048576).toFixed(1)} MB. Maximum size is 2.5 MB. Try a shorter clip.`
  );
}
        setStatus("Uploading...");
        uploadAbort.current = new AbortController();
        media = [{ type: "video", url: await upload(clip, "post-video", `clip.${clip.type.includes("mp4") ? "mp4" : "webm"}`, (value) => setProgress(value), uploadAbort.current.signal), bytes: clip.size, width: vmeta?.width, height: vmeta?.height }];
      }
      if (!media.length && !body.trim() && !title.trim()) throw new Error("Add a photo, a video or some text first.");
      setStatus("Publishing...");
      const tags = tagsText.split(/[\s,#]+/).map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 10);
      const { error: dbError } = await createClient().from("posts").insert({
        user_id: me, request_id: requestId, type, title: title.trim() || null, body: body.trim(), tags, location: location.trim() || null, media,
        image_url: media[0]?.type === "image" ? media[0].url : null, comment_policy: commentPolicy, share_policy: sharePolicy,
      });
      if (dbError && dbError.code !== "23505") throw dbError;
      if (dbError?.code === "23505") {
        setStatus("This post was already published.");
      }
      void deletePostDraft(requestId).catch(() => undefined);
      onPublished();
    } catch (e) {
      const m = (e as { message?: string })?.message ?? "Something went wrong.";
      setError(/column|schema cache/i.test(m) ? "Database update needed: run supabase/migrations/post_settings.sql in Supabase." : m);
    }
    setBusy(false);
  };

  const suggestCaptions = async () => {
    setSuggestingCaption(true);
    setError("");
    setCaptionSuggestions([]);
    try {
      const suggestions = await generateAiSuggestions("caption", {
        title,
        caption: body,
        postType: type,
        tags: tagsText,
        location,
      });
      setCaptionSuggestions(suggestions);
    } catch (suggestionError) {
      setError(suggestionError instanceof Error ? suggestionError.message : "Could not generate caption suggestions.");
    } finally {
      setSuggestingCaption(false);
    }
  };

  const clipEnd = vmeta ? Math.min(vmeta.duration, start + MEDIA_LIMITS.videoMaxSeconds) : 0;
  const selectTab = (next: typeof composerTab) => {
    setComposerTab(next);
    if (next === "Photo") {
      imageInputRef.current?.click();
      return;
    }
    if (next === "Video") {
      videoInputRef.current?.click();
      return;
    }
    if (next === "Achievement") setType("achievement");
    else setType("vibe");
    setFile(null);
    setKind(null);
    setPreview("");
    setStep("details");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#07061a]/85 backdrop-blur-sm sm:p-4" role="dialog" aria-modal="true" aria-label="Create post">
      <div className="flex h-dvh max-h-dvh w-full max-w-xl flex-col overflow-hidden border border-white/[0.06] bg-[#110f2e] text-[#f4f2ff] shadow-2xl sm:h-auto sm:max-h-[94dvh] sm:rounded-2xl">
        <header className="flex items-center gap-2 border-b border-white/10 p-3">
          {step !== "media" ? <button onClick={() => setStep(step === "details" ? (file ? "edit" : "media") : "media")} aria-label="Back" className="rounded-full p-2 hover:bg-white/10"><ArrowLeft className="h-5 w-5" /></button> : null}
          <h2 className="flex-1 text-base font-semibold">{step === "media" ? "Create post" : step === "edit" ? "Edit media" : "New post"}</h2>
          {step === "edit" ? <button onClick={() => setStep("details")} className="rounded-full bg-blue-600 px-4 py-1.5 text-sm font-semibold text-white">Next</button> : null}
          <button onClick={requestClose} aria-label="Close" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"><X className="h-5 w-5" /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="mb-4 grid grid-cols-4 gap-1 rounded-full bg-[#07061a] p-1" role="tablist" aria-label="Post type">
            {(["Post", "Photo", "Video", "Achievement"] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={composerTab === item} onClick={() => selectTab(item)} className={`min-h-10 rounded-full px-1 text-xs font-semibold sm:text-sm ${composerTab === item ? "bg-linear-to-r from-[#7c3aed] to-[#2563eb] text-white" : "text-[#a8a2c9]"}`}>{item}</button>)}
          </div>
          <input ref={imageInputRef} type="file" accept="image/*" className="sr-only" onChange={(event) => { void pick(event.target.files?.[0], "image"); event.currentTarget.value = ""; }} />
          <input ref={videoInputRef} type="file" accept="video/*" className="sr-only" onChange={(event) => { void pick(event.target.files?.[0], "video"); event.currentTarget.value = ""; }} />
          {error ? <p role="alert" className="mb-3 rounded-lg border border-pink-400/20 bg-pink-400/10 p-3 text-sm text-pink-100">{error}</p> : null}

          {step === "media" ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <label className="flex min-h-20 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-violet-300/20 bg-violet-500/10 px-3 text-sm font-semibold text-violet-100">
                  <Video className="h-6 w-6" />Camera
                  <input type="file" accept="image/*,video/*" capture="environment" className="sr-only" onChange={(event) => {
                    const selected = event.currentTarget.files?.[0];
                    if (selected) void pick(selected, selected.type.startsWith("video/") ? "video" : "image");
                    event.currentTarget.value = "";
                  }} />
                </label>
                <button type="button" onClick={() => imageInputRef.current?.click()} className="flex min-h-20 flex-col items-center justify-center gap-2 rounded-2xl border border-white/10 px-3 text-sm font-semibold text-zinc-200">
                  <ImagePlus className="h-6 w-6 text-blue-300" />Gallery / Upload
                </button>
              </div>
              <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 p-4 hover:bg-white/5">
                <ImagePlus className="h-6 w-6 text-blue-400" /><span><span className="block font-medium">Photo</span><span className="text-xs text-zinc-400">Shrunk to under 70 KB automatically</span></span>
                <input type="file" accept="image/*" className="hidden" onChange={(e) => { void pick(e.target.files?.[0], "image"); e.currentTarget.value = ""; }} />
              </label>
              <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 p-4 hover:bg-white/5">
                <Video className="h-6 w-6 text-pink-400" /><span><span className="block font-medium">Video</span><span className="text-xs text-zinc-400">Any length. You pick the best 30 seconds.</span></span>
                <input type="file" accept="video/*" className="hidden" onChange={(e) => { void pick(e.target.files?.[0], "video"); e.currentTarget.value = ""; }} />
              </label>
              <button onClick={() => { setFile(null); setKind(null); setPreview(""); setStep("details"); }} className="flex w-full items-center gap-3 rounded-xl border border-white/10 p-4 text-left hover:bg-white/5"><Type className="h-6 w-6 text-violet-300" /><span className="font-medium">Text only</span></button>
              <a href="https://www.capcut.com/" target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-xs text-zinc-400 hover:text-zinc-200"><Scissors className="h-4 w-4" />Edit in CapCut first, then upload the exported file here.</a>
            </div>
          ) : null}

          {step === "edit" && file ? (
            <div className="space-y-4">
              {kind === "image" ? (
                <div className="mx-auto max-h-[46vh] w-full max-w-sm overflow-hidden rounded-xl bg-black" style={ratio ? { aspectRatio: String(ratio) } : undefined}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={preview} alt="Preview" className={`h-full w-full ${ratio ? "object-cover" : "object-contain"}`} style={{ filter: canFilter ? filterCss : "none" }} />
                </div>
              ) : (
                <video ref={videoRef} src={preview} controls playsInline className="mx-auto max-h-[46vh] rounded-xl bg-black" style={{ filter: canFilter ? filterCss : "none" }} />
              )}

              {kind === "video" && vmeta ? (
                <div>
                  <p className="mb-1 text-sm">Clip: {Math.floor(start)}s to {Math.floor(clipEnd)}s <span className="text-zinc-400">(max 30 seconds)</span></p>
                  {vmeta.duration > MEDIA_LIMITS.videoMaxSeconds ? (
                    <input type="range" min={0} max={Math.max(0, vmeta.duration - MEDIA_LIMITS.videoMaxSeconds)} step={1} value={start} onChange={(e) => setStart(Number(e.target.value))} className="w-full accent-blue-500" aria-label="Clip start" />
                  ) : null}
                </div>
              ) : null}

              {kind === "image" ? (
                <div className="flex gap-2">
                  {ASPECTS.map((a) => <button key={a.id} onClick={() => setAspect(a.id)} className={`rounded-full px-3 py-1 text-sm ${aspect === a.id ? "bg-blue-600 text-white" : "bg-zinc-800 text-zinc-300"}`}>{a.name}</button>)}
                </div>
              ) : null}

              {canFilter ? (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {FILTERS.map((f) => <button key={f.id} onClick={() => setFilterId(f.id)} className={`shrink-0 rounded-full px-3 py-1.5 text-sm ${filterId === f.id ? "bg-blue-600 text-white" : "bg-zinc-800 text-zinc-300"}`}>{f.name}</button>)}
                </div>
              ) : <p className="text-xs text-zinc-500">Filters need Chrome, Edge or Firefox.</p>}
            </div>
          ) : null}

          {step === "details" ? (
            <div className="space-y-4">
              <p className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-xs text-zinc-400">Draft: saved locally on this device. Local drafts do not sync across devices.</p>
              <button type="button" onClick={() => { imageInputRef.current?.click(); }} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#07061a] text-sm font-semibold text-[#d7d2ef] hover:border-violet-400"><ImagePlus className="h-4 w-4" />Add Media</button>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(typeMeta) as PostType[]).map((k) => { const { Icon, label } = typeMeta[k]; return (
                  <button key={k} onClick={() => setType(k)} className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ${type === k ? "bg-blue-600 text-white" : "bg-zinc-800 text-zinc-300"}`}><Icon className="h-4 w-4" />{label}</button>
                ); })}
              </div>
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder="Title (optional)" className={input} />
              <div>
                <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} rows={4} placeholder="Write a caption..." className={input} />
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                  <button type="button" onClick={() => setEmoji(!emoji)} className="flex min-h-10 items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"><Smile className="h-4 w-4" />Emoji</button>
                  <button type="button" onClick={() => void suggestCaptions()} disabled={suggestingCaption} className="flex min-h-10 items-center gap-1.5 text-xs font-medium text-violet-300 hover:text-violet-200 disabled:opacity-50"><Sparkles className="h-4 w-4" />{suggestingCaption ? "Generating..." : "Suggest captions"}</button>
                </div>
                {emoji ? <div className="mt-1 grid max-h-28 grid-cols-8 gap-1 overflow-y-auto rounded-lg bg-zinc-800 p-2 text-xl">{EMOJIS.map((e) => <button key={e} onClick={() => setBody((b) => b + e)} className="rounded hover:bg-white/10">{e}</button>)}</div> : null}
                {captionSuggestions.length ? (
                  <div className="mt-2 space-y-2" aria-label="AI caption suggestions">
                    {captionSuggestions.map((suggestion, index) => (
                      <button key={`${index}-${suggestion}`} type="button" onClick={() => { setBody(suggestion); setCaptionSuggestions([]); }} className="block min-h-11 w-full rounded-xl border border-violet-300/20 bg-violet-400/5 px-3 py-2 text-left text-sm text-zinc-200 hover:bg-violet-400/10">
                        {suggestion}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <input value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="Add Tags (max 10)" className={input} />
              <div className="relative"><MapPin className="absolute left-3 top-3 h-4 w-4 text-zinc-500" /><input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={80} placeholder="Add Location" className={`${input} pl-9`} /></div>
              <div className="flex min-h-11 items-center gap-2 text-sm text-[#c9c4e8]"><Globe2 className="h-4 w-4 text-violet-300" />Visibility <span className="rounded-full border border-white/10 bg-[#07061a] px-3 py-1 text-xs">Public</span></div>
              <label className="block text-sm"><span className="mb-1 block text-zinc-400">Who can comment</span>
                <select value={commentPolicy} onChange={(e) => setCommentPolicy(e.target.value)} className={input}><option value="everyone">Everyone</option><option value="followers">Only my followers</option><option value="off">No one (comments off)</option></select></label>
              <label className="block text-sm"><span className="mb-1 block text-zinc-400">Who can repost and share</span>
                <select value={sharePolicy} onChange={(e) => setSharePolicy(e.target.value)} className={input}><option value="everyone">Everyone</option><option value="followers">Only my followers</option><option value="nobody">No one</option></select></label>
            </div>
          ) : null}
        </div>

        {step === "details" ? (
          <footer className="border-t border-white/10 p-3">
            {busy ? <div className="mb-2"><p className="text-xs text-zinc-400">{status}</p>{kind === "video" ? <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-800"><div className="h-full bg-blue-500 transition-all" style={{ width: `${Math.round(progress * 100)}%` }} /></div> : null}</div> : null}
            {busy ? (
              <button type="button" onClick={() => uploadAbort.current?.abort()} className="mb-2 min-h-11 w-full rounded-xl border border-white/10 text-sm font-semibold text-zinc-300">Cancel upload</button>
            ) : null}
            <button onClick={() => void publish()} disabled={busy} className="w-full rounded-xl bg-linear-to-r from-[#7c3aed] to-[#2563eb] py-3 font-semibold text-white disabled:opacity-50">{busy ? "Please wait..." : "Post"}</button>
          </footer>
        ) : null}
      </div>
    </div>
  );
}
