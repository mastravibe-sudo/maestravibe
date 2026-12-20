"use client";

import { useCallback, useEffect, useState } from "react";
import { Camera, Loader2, RefreshCw } from "lucide-react";

type SocialAccount = {
  id: string;
  provider: string;
  account_name: string | null;
  username: string | null;
  avatar_url: string | null;
  status: string;
  connected_at: string;
};

export default function SocialAccountsSettings() {
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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

  const instagramAccounts = accounts.filter(
    (account) => account.provider === "instagram"
  );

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

      <div className="mt-4 rounded-xl border border-white/[0.06] bg-black/10 p-3">
        <div className="flex items-center gap-3">
          <Camera className="h-5 w-5 text-pink-300" />

          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Instagram</p>
            <p className="text-xs text-[#a8a2c9]">
              {loading
                ? "Checking connection..."
                : `${instagramAccounts.length} account(s) connected`}
            </p>
          </div>

          <span className="rounded-full border border-white/10 px-2 py-1 text-[10px] text-[#c4bce4]">
            {instagramAccounts.some((account) => account.status === "active")
              ? "Connected"
              : "Not connected"}
          </span>
        </div>

        {instagramAccounts.map((account) => (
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
                <Camera className="h-4 w-4 text-pink-300" />
              </div>
            )}

            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-white">
                {account.username ? `@${account.username}` : account.account_name}
              </p>
              <p className="text-xs text-[#a8a2c9]">
                {account.status === "active" ? "Active connection" : account.status}
              </p>
            </div>
          </div>
        ))}

        {!loading && !instagramAccounts.length ? (
          <p className="mt-3 text-xs text-[#a8a2c9]">
            No Instagram account connected yet.
          </p>
        ) : null}

        {error ? (
          <p role="alert" className="mt-3 text-xs text-pink-200">
            {error}
          </p>
        ) : null}

        <a
          href="/api/social/instagram/connect"
          className="mt-4 flex min-h-11 w-full items-center justify-center rounded-lg bg-linear-to-r from-[#7c3aed] to-[#db2777] px-4 text-sm font-semibold text-white hover:opacity-90"
        >
          Connect Instagram
        </a>
      </div>
    </section>
  );
}