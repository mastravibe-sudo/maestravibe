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
  icon: typeof Camera;
  iconClass: string;
  enabled: boolean;
  emptyText: string;
};

const PLATFORMS: PlatformConfig[] = [
  {
    provider: "instagram",
    label: "Instagram",
    icon: Camera,
    iconClass: "text-pink-300",
    enabled: true,
    emptyText: "No Instagram account connected yet.",
  },
  {
    provider: "facebook",
    label: "Facebook Pages",
    icon: ThumbsUp,
    iconClass: "text-blue-300",
    enabled: true,
    emptyText: "No Facebook Page connected yet.",
  },
  {
    provider: "threads",
    label: "Threads",
    icon: AtSign,
    iconClass: "text-slate-200",
    enabled: true,
    emptyText: "No Threads account connected yet.",
  },
  {
    provider: "tiktok",
    label: "TikTok",
    icon: Music2,
    iconClass: "text-cyan-300",
    enabled: true,
    emptyText: "No TikTok account connected yet.",
  },
  {
    provider: "google",
    label: "YouTube",
    icon: PlayCircle,
    iconClass: "text-red-300",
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
    <section className="rounded-xl border border-white/[0.06] bg-[#110f2e] p-4">
      <div className="flex items-center gap-3">
        <Camera className="h-5 w-5 text-pink-300" />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">Social Accounts</h2>
          <p className="mt-1 text-xs text-[#a8a2c9]">
            Connect your social platforms to Maestra Vibe.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAccounts()}
          disabled={loading}
          aria-label="Refresh connected accounts"
          className="rounded-lg p-2 text-[#a8a2c9] hover:bg-white/5 disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
        </button>
      </div>

      {notice ? (
        <p
          role="status"
          className={`mt-4 rounded-lg border px-3 py-2 text-xs ${
            notice.tone === "ok"
              ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
              : "border-pink-400/30 bg-pink-400/10 text-pink-200"
          }`}
        >
          {notice.text}
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="mt-3 text-xs text-pink-200">
          {error}
        </p>
      ) : null}

      {PLATFORMS.map((platform) => {
        const Icon = platform.icon;
        const platformAccounts = accounts.filter(
          (account) => account.provider === platform.provider
        );
        const isConnected = platformAccounts.some(
          (account) => account.status === "active"
        );

        return (
          <div
            key={platform.provider}
            className="mt-4 rounded-xl border border-white/[0.06] bg-black/10 p-3"
          >
            <div className="flex items-center gap-3">
              <Icon className={`h-5 w-5 ${platform.iconClass}`} />

              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{platform.label}</p>
                <p className="text-xs text-[#a8a2c9]">
                  {loading
                    ? "Checking connection..."
                    : `${platformAccounts.length} account(s) connected`}
                </p>
              </div>

              <span className="rounded-full border border-white/10 px-2 py-1 text-[10px] text-[#c4bce4]">
                {isConnected ? "Connected" : "Not connected"}
              </span>
            </div>

            {platformAccounts.map((account) => (
              <div
                key={account.id}
                className="mt-3 flex items-center gap-3 border-t border-white/[0.06] pt-3"
              >
                {account.avatar_url ? (
                  <img
                    src={account.avatar_url}
                    alt=""
                    className="h-9 w-9 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/5">
                    <Icon className={`h-4 w-4 ${platform.iconClass}`} />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-white">
                    {account.username
                      ? `@${account.username}`
                      : account.account_name}
                  </p>
                  <p className="text-xs text-[#a8a2c9]">
                    {account.status === "active"
                      ? "Active connection"
                      : account.status}
                  </p>

                  {platform.provider === "tiktok" &&
                  account.status === "active" ? (
                    <div className="mt-3 space-y-2">
                      <label
                        htmlFor={`tiktok-video-${account.id}`}
                        className="block text-xs font-semibold text-white"
                      >
                        Upload a video draft
                      </label>

                      <input
                        id={`tiktok-video-${account.id}`}
                        type="file"
                        accept="video/mp4,video/webm,video/quicktime"
                        disabled={tiktokUploadingAccountId !== null}
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0] ?? null;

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
                        className="block w-full text-xs text-[#c4bce4] file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-white/15 disabled:opacity-50"
                      />

                      <p className="text-[11px] text-[#a8a2c9]">
                        MP4, WebM or MOV · Maximum 4 MB · Uploaded as a TikTok draft
                      </p>

                      <button
                        type="button"
                        onClick={() => void uploadTikTokDraft(account.id)}
                        disabled={
                          !tiktokFiles[account.id] ||
                          tiktokUploadingAccountId !== null
                        }
                        className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-violet-600 px-4 text-xs font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {tiktokUploadingAccountId === account.id ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Uploading...
                          </>
                        ) : (
                          "Upload to TikTok Draft"
                        )}
                      </button>

                      {tiktokUploadMessages[account.id] ? (
                        <p
                          role={
                            tiktokUploadMessages[account.id].tone === "error"
                              ? "alert"
                              : "status"
                          }
                          className={`rounded-lg border px-3 py-2 text-xs ${
                            tiktokUploadMessages[account.id].tone === "ok"
                              ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
                              : "border-pink-400/30 bg-pink-400/10 text-pink-200"
                          }`}
                        >
                          {tiktokUploadMessages[account.id].text}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}

            {!loading && !platformAccounts.length ? (
              <p className="mt-3 text-xs text-[#a8a2c9]">
                {platform.emptyText}
              </p>
            ) : null}

            {platform.enabled ? (
              <a
                href={`/api/social/${platform.provider}/connect`}
                className="mt-4 flex min-h-11 w-full items-center justify-center rounded-lg bg-linear-to-r from-[#7c3aed] to-[#db2777] px-4 text-sm font-semibold text-white hover:opacity-90"
              >
                {platformAccounts.length
                  ? `Reconnect ${platform.label}`
                  : `Connect ${platform.label}`}
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="mt-4 flex min-h-11 w-full cursor-not-allowed items-center justify-center rounded-lg border border-white/10 px-4 text-sm font-semibold text-[#a8a2c9] opacity-60"
              >
                Coming soon
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}