"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AtSign,
  Camera,
  Loader2,
  Music2,
  PlayCircle,
  RefreshCw,
  ThumbsUp,
  Upload,
} from "lucide-react";

type SocialAccount = {
  id: string;
  provider: string;
  account_name: string | null;
  username: string | null;
  avatar_url: string | null;
  status: string;
  connected_at: string;
};

type PlatformConfig = {
  provider: string;
  label: string;
  hint: string;
  icon: typeof Camera;
  iconClass: string;
  tileClass: string;
  enabled: boolean;
  emptyText: string;
};

const PLATFORMS: PlatformConfig[] = [
  {
    provider: "instagram",
    label: "Instagram",
    hint: "Business and Creator accounts",
    icon: Camera,
    iconClass: "text-pink-300",
    tileClass: "bg-pink-400/10 ring-pink-300/20",
    enabled: true,
    emptyText: "No Instagram account connected yet.",
  },
  {
    provider: "facebook",
    label: "Facebook Pages",
    hint: "Pages you manage",
    icon: ThumbsUp,
    iconClass: "text-blue-300",
    tileClass: "bg-blue-400/10 ring-blue-300/20",
    enabled: true,
    emptyText: "No Facebook Page connected yet.",
  },
  {
    provider: "threads",
    label: "Threads",
    hint: "Threads profile",
    icon: AtSign,
    iconClass: "text-slate-200",
    tileClass: "bg-slate-300/10 ring-slate-200/20",
    enabled: true,
    emptyText: "No Threads account connected yet.",
  },
  {
    provider: "tiktok",
    label: "TikTok",
    hint: "TikTok creator account",
    icon: Music2,
    iconClass: "text-cyan-300",
    tileClass: "bg-cyan-400/10 ring-cyan-300/20",
    enabled: true,
    emptyText: "No TikTok account connected yet.",
  },
  {
    provider: "google",
    label: "YouTube",
    hint: "YouTube channel",
    icon: PlayCircle,
    iconClass: "text-red-300",
    tileClass: "bg-red-400/10 ring-red-300/20",
    enabled: false,
    emptyText: "YouTube connection is coming soon.",
  },
];

type Notice = { tone: "ok" | "error"; text: string };

function buildNotice(params: URLSearchParams): Notice | null {
  const result = params.get("social");
  if (!result) return null;

  const provider = params.get("provider");
  const platform =
    PLATFORMS.find((item) => item.provider === provider)?.label ?? "Social";
  const stage = params.get("stage");
  const detail = params.get("detail");

  switch (result) {
    case "connected":
      return { tone: "ok", text: `${platform} connected successfully.` };
    case "cancelled":
      return { tone: "error", text: `${platform} connection was cancelled.` };
    case "no-instagram-assets":
      return {
        tone: "error",
        text: "No Instagram professional account was shared. Please try again and select an account.",
      };
    case "no-facebook-pages":
      return {
        tone: "error",
        text: "No Facebook Page was shared. Please try again and select at least one Page.",
      };
    case "account-not-approved":
      return {
        tone: "error",
        text: "Your Maestra Vibe account must be approved before connecting social accounts.",
      };
    case "invalid-state":
    case "invalid-callback":
      return {
        tone: "error",
        text: `${platform} connection expired or was invalid. Please try again.`,
      };
    case "connection-failed":
      return {
        tone: "error",
        text:
          `${platform} connection failed` +
          (stage ? ` (step: ${stage})` : "") +
          (detail ? `: ${detail}` : "."),
      };
    default:
      return null;
  }
}

function statusMeta(status: string) {
  switch (status) {
    case "active":
      return { label: "Active", dot: "bg-emerald-400", text: "text-emerald-200" };
    case "expired":
      return { label: "Expired", dot: "bg-amber-400", text: "text-amber-200" };
    case "revoked":
      return { label: "Access revoked", dot: "bg-rose-400", text: "text-rose-200" };
    default:
      return { label: "Needs attention", dot: "bg-rose-400", text: "text-rose-200" };
  }
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function SocialAccountsSettings() {
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [tiktokFiles, setTiktokFiles] = useState<Record<string, File | null>>({});
  const [tiktokUploadingAccountId, setTiktokUploadingAccountId] = useState<string | null>(null);
  const [tiktokUploadMessages, setTiktokUploadMessages] = useState<Record<string, Notice>>({});

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/social/accounts", {
        cache: "no-store",
        credentials: "same-origin",
      });

      const result: unknown = await response.json();

      if (!response.ok || !result || typeof result !== "object") {
        throw new Error("Could not load social accounts.");
      }

      const data = result as { accounts?: SocialAccount[] };
      setAccounts(Array.isArray(data.accounts) ? data.accounts : []);
    } catch {
      setError("Could not load connected accounts. Please try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const found = buildNotice(params);

    if (found) {
      setNotice(found);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  async function uploadTikTokDraft(accountId: string) {
    const file = tiktokFiles[accountId];

    if (!file) {
      setTiktokUploadMessages((previous) => ({
        ...previous,
        [accountId]: { tone: "error", text: "Choose a video first." },
      }));
      return;
    }

    const allowedTypes = ["video/mp4", "video/webm", "video/quicktime"];

    if (!allowedTypes.includes(file.type)) {
      setTiktokUploadMessages((previous) => ({
        ...previous,
        [accountId]: {
          tone: "error",
          text: "Choose an MP4, WebM, or MOV video.",
        },
      }));
      return;
    }

    if (file.size === 0 || file.size > 4 * 1024 * 1024) {
      setTiktokUploadMessages((previous) => ({
        ...previous,
        [accountId]: {
          tone: "error",
          text: "Video must be no larger than 4 MB.",
        },
      }));
      return;
    }

    setTiktokUploadingAccountId(accountId);
    setTiktokUploadMessages((previous) => ({
      ...previous,
      [accountId]: { tone: "ok", text: "Uploading video to TikTok..." },
    }));

    try {
      const form = new FormData();
      form.append("accountId", accountId);
      form.append("file", file, file.name);

      const response = await fetch("/api/social/tiktok/upload", {
        method: "POST",
        credentials: "same-origin",
        body: form,
        cache: "no-store",
      });

      const result: unknown = await response.json().catch(() => null);

      if (
        !response.ok ||
        !result ||
        typeof result !== "object" ||
        typeof (result as { message?: unknown }).message !== "string"
      ) {
        const message =
          result &&
          typeof result === "object" &&
          typeof (result as { error?: unknown }).error === "string"
            ? (result as { error: string }).error
            : "TikTok video upload failed.";

        throw new Error(message);
      }

      const message = (result as { message: string }).message;

      setTiktokUploadMessages((previous) => ({
        ...previous,
        [accountId]: { tone: "ok", text: message },
      }));

      setTiktokFiles((previous) => ({
        ...previous,
        [accountId]: null,
      }));

      const input = document.getElementById(
        `tiktok-video-${accountId}`
      ) as HTMLInputElement | null;

      if (input) input.value = "";
    } catch (error) {
      setTiktokUploadMessages((previous) => ({
        ...previous,
        [accountId]: {
          tone: "error",
          text:
            error instanceof Error
              ? error.message
              : "TikTok video upload failed.",
        },
      }));
    } finally {
      setTiktokUploadingAccountId(null);
    }
  }

  return (
    <section className="rounded-2xl border border-white/[0.07] bg-[#110f2e] p-4 shadow-lg shadow-black/20 sm:p-5">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-400/10 ring-1 ring-violet-300/20">
          <Camera className="h-5 w-5 text-violet-200" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold tracking-tight">
            Social Accounts
          </h2>
          <p className="mt-0.5 text-xs text-[#a8a2c9]">
            Connect your social platforms to Maestra Vibe.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAccounts()}
          disabled={loading}
          aria-label="Refresh connected accounts"
          className="flex h-10 w-10 items-center justify-center rounded-lg text-[#a8a2c9] transition hover:bg-white/5 hover:text-white disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
        </button>
      </div>

      {notice ? (
        <div
          role={notice.tone === "ok" ? "status" : "alert"}
          className={`mt-4 flex items-start gap-3 rounded-xl border px-3 py-2.5 text-xs leading-relaxed ${
            notice.tone === "ok"
              ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-100"
              : "border-rose-400/30 bg-rose-400/10 text-rose-100"
          }`}
        >
          <span
            aria-hidden="true"
            className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
              notice.tone === "ok" ? "bg-emerald-400" : "bg-rose-400"
            }`}
          />
          <p className="min-w-0 flex-1 break-words">{notice.text}</p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss message"
            className="-m-1 rounded p-1 text-base leading-none opacity-70 hover:opacity-100"
          >
            &times;
          </button>
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-xl border border-rose-400/30 bg-rose-400/10 px-3 py-2.5 text-xs text-rose-100"
        >
          {error}
        </p>
      ) : null}

      <div className="mt-4 grid items-start gap-3 md:grid-cols-2">
        {PLATFORMS.map((platform) => {
          const Icon = platform.icon;
          const platformAccounts = accounts.filter(
            (account) => account.provider === platform.provider
          );
          const isConnected = platformAccounts.some(
            (account) => account.status === "active"
          );
          const needsAttention = !isConnected && platformAccounts.length > 0;

          let pillText = "Not connected";
          let pillClass = "border-white/10 text-[#a8a2c9]";
          let pillDot = "bg-slate-500";

          if (!platform.enabled) {
            pillText = "Coming soon";
          } else if (isConnected) {
            pillText = "Connected";
            pillClass = "border-emerald-400/30 bg-emerald-400/10 text-emerald-200";
            pillDot = "bg-emerald-400";
          } else if (needsAttention) {
            pillText = "Needs reconnect";
            pillClass = "border-amber-400/30 bg-amber-400/10 text-amber-200";
            pillDot = "bg-amber-400";
          }

          return (
            <div
              key={platform.provider}
              className={`flex flex-col rounded-xl border border-white/[0.07] bg-black/15 p-3.5 ${
                platform.enabled ? "" : "opacity-80"
              }`}
            >
              <div className="flex items-start gap-3">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ${platform.tileClass}`}
                >
                  <Icon className={`h-5 w-5 ${platform.iconClass}`} />
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">
                    {platform.label}
                  </p>
                  <p className="truncate text-xs text-[#a8a2c9]">
                    {loading
                      ? "Checking connection..."
                      : platform.enabled
                        ? `${platformAccounts.length} account(s) connected`
                        : platform.hint}
                  </p>
                </div>

                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] font-medium ${pillClass}`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${pillDot}`}
                  />
                  {pillText}
                </span>
              </div>

              {loading && !platformAccounts.length ? (
                <div className="mt-3 h-12 animate-pulse rounded-lg bg-white/5" />
              ) : null}

              {platformAccounts.length ? (
                <ul className="mt-3 divide-y divide-white/[0.06] border-t border-white/[0.06]">
                  {platformAccounts.map((account) => {
                    const meta = statusMeta(account.status);
                    const date = formatDate(account.connected_at);
                    const showTikTokUpload =
                      platform.provider === "tiktok" &&
                      account.status === "active";
                    const selectedFile = tiktokFiles[account.id] ?? null;
                    const isUploadingThis =
                      tiktokUploadingAccountId === account.id;
                    const uploadMessage = tiktokUploadMessages[account.id];

                    return (
                      <li key={account.id} className="py-2.5">
                        <div className="flex items-center gap-3">
                          {account.avatar_url ? (
                            <img
                              src={account.avatar_url}
                              alt=""
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="h-10 w-10 shrink-0 rounded-full object-cover ring-1 ring-white/15"
                            />
                          ) : (
                            <div
                              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ring-1 ${platform.tileClass}`}
                            >
                              <Icon
                                className={`h-4 w-4 ${platform.iconClass}`}
                              />
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-white">
                              {account.username
                                ? `@${account.username}`
                                : account.account_name || "Unnamed account"}
                            </p>
                            <p className="truncate text-xs text-[#a8a2c9]">
                              {account.username && account.account_name
                                ? account.account_name
                                : date
                                  ? `Connected ${date}`
                                  : ""}
                            </p>
                          </div>

                          <span
                            className={`inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium ${meta.text}`}
                          >
                            <span
                              aria-hidden="true"
                              className={`h-1.5 w-1.5 rounded-full ${meta.dot}`}
                            />
                            {meta.label}
                          </span>
                        </div>

                        {showTikTokUpload ? (
                          <div className="mt-3 space-y-3 rounded-xl border border-cyan-300/15 bg-cyan-400/[0.04] p-3">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-semibold text-white">
                                Upload a video draft
                              </p>
                              <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-[#c4bce4]">
                                Saved as draft
                              </span>
                            </div>

                            <input
                              id={`tiktok-video-${account.id}`}
                              type="file"
                              accept="video/mp4,video/webm,video/quicktime"
                              disabled={tiktokUploadingAccountId !== null}
                              onChange={(event) => {
                                const file =
                                  event.currentTarget.files?.[0] ?? null;

                                setTiktokFiles((previous) => ({
                                  ...previous,
                                  [account.id]: file,
                                }));

                                setTiktokUploadMessages((previous) => {
                                  const next = { ...previous };
                                  delete next[account.id];
                                  return next;
                                });
                              }}
                              className="peer sr-only"
                            />

                            <label
                              htmlFor={`tiktok-video-${account.id}`}
                              className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-white/15 bg-black/20 px-3 py-3 transition hover:border-cyan-300/40 hover:bg-white/[0.03] peer-focus-visible:ring-2 peer-focus-visible:ring-cyan-300/60 peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
                            >
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-cyan-400/10 ring-1 ring-cyan-300/20">
                                <Upload className="h-4 w-4 text-cyan-200" />
                              </span>

                              <span className="min-w-0 flex-1">
                                {selectedFile ? (
                                  <>
                                    <span className="block truncate text-xs font-medium text-white">
                                      {selectedFile.name}
                                    </span>
                                    <span className="block text-[11px] text-[#a8a2c9]">
                                      {formatSize(selectedFile.size)} &middot;
                                      Tap to change
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <span className="block text-xs font-medium text-white">
                                      Choose a video
                                    </span>
                                    <span className="block text-[11px] text-[#a8a2c9]">
                                      MP4, WebM or MOV &middot; Maximum 4 MB
                                    </span>
                                  </>
                                )}
                              </span>
                            </label>

                            <button
                              type="button"
                              onClick={() => void uploadTikTokDraft(account.id)}
                              disabled={
                                !tiktokFiles[account.id] ||
                                tiktokUploadingAccountId !== null
                              }
                              className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-violet-600 px-4 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {isUploadingThis ? (
                                <>
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                  Uploading...
                                </>
                              ) : (
                                "Upload to TikTok Draft"
                              )}
                            </button>

                            {isUploadingThis ? (
                              <div
                                role="status"
                                className="rounded-lg border border-cyan-300/20 bg-cyan-400/10 px-3 py-2.5 text-xs text-cyan-100"
                              >
                                <p>Uploading video to TikTok. Please keep this page open.</p>
                                <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
                                  <div className="h-full w-1/2 animate-pulse rounded-full bg-cyan-300/70" />
                                </div>
                              </div>
                            ) : uploadMessage ? (
                              <div
                                role={
                                  uploadMessage.tone === "error"
                                    ? "alert"
                                    : "status"
                                }
                                className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs leading-relaxed ${
                                  uploadMessage.tone === "ok"
                                    ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-100"
                                    : "border-rose-400/30 bg-rose-400/10 text-rose-100"
                                }`}
                              >
                                <span
                                  aria-hidden="true"
                                  className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                                    uploadMessage.tone === "ok"
                                      ? "bg-emerald-400"
                                      : "bg-rose-400"
                                  }`}
                                />
                                <p className="min-w-0 flex-1 break-words">
                                  {uploadMessage.text}
                                </p>
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              {!loading && !platformAccounts.length ? (
                <p className="mt-3 rounded-lg border border-dashed border-white/10 px-3 py-3 text-center text-xs text-[#a8a2c9]">
                  {platform.emptyText}
                </p>
              ) : null}

              <div className="mt-auto pt-4">
                {platform.enabled ? (
                  <a
                    href={`/api/social/${platform.provider}/connect`}
                    className={
                      platformAccounts.length
                        ? "flex min-h-11 w-full items-center justify-center rounded-lg border border-white/15 px-4 text-sm font-semibold text-white transition hover:bg-white/5"
                        : "flex min-h-11 w-full items-center justify-center rounded-lg bg-linear-to-r from-[#7c3aed] to-[#db2777] px-4 text-sm font-semibold text-white transition hover:opacity-90"
                    }
                  >
                    {platformAccounts.length
                      ? `Reconnect ${platform.label}`
                      : `Connect ${platform.label}`}
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="flex min-h-11 w-full cursor-not-allowed items-center justify-center rounded-lg border border-white/10 px-4 text-sm font-semibold text-[#a8a2c9] opacity-60"
                  >
                    Coming soon
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}