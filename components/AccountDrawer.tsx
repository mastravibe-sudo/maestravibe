"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CircleHelp, Compass, Download, House, Inbox, LogOut, Plus, Settings, Share2, ShoppingBag, UserRound, X } from "lucide-react";
import type { CurrentUserProfile } from "@/components/CurrentUserContext";
import { createClient } from "@/lib/supabase/client";
import { SITE_URL } from "@/lib/site";
import { useOverlayHistory } from "@/lib/useOverlayHistory";

export default function AccountDrawer({
  open,
  onClose,
  profile,
  userId,
}: {
  open: boolean;
  onClose: () => void;
  profile: CurrentUserProfile | null;
  userId: string | null;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useOverlayHistory(() => closeRef.current(), open);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      opener?.focus();
    };
  }, [onClose, open]);

  const shareApp = async () => {
    const shareData = { title: "Maestra Vibe", text: "Join me on Maestra Vibe.", url: SITE_URL };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
        return;
      }
      await navigator.clipboard.writeText(SITE_URL);
      setNotice("App link copied.");
    } catch (shareError) {
      if (shareError instanceof DOMException && shareError.name === "AbortError") return;
      setError("Could not share the app link.");
    }
  };

  const signOut = async () => {
    const { error: signOutError } = await createClient().auth.signOut();
    if (signOutError) {
      setError(signOutError.message);
      return;
    }
    onClose();
    router.push("/login");
    router.refresh();
  };

  return (
    <div
      aria-hidden={!open}
      inert={!open}
      className={`fixed inset-0 z-[70] transition-colors duration-300 ${open ? "pointer-events-auto bg-black/65 opacity-100 backdrop-blur-sm" : "pointer-events-none bg-transparent opacity-0"}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        role={open ? "dialog" : undefined}
        aria-modal={open || undefined}
        aria-labelledby="account-drawer-title"
        className={`flex h-full w-[min(86vw,22rem)] flex-col border-r border-white/10 bg-[#100d24] p-5 text-[#f4f2ff] shadow-2xl transition-transform duration-300 ease-out ${open ? "translate-x-0" : "-translate-x-full"}`}
      >
        <header className="mb-8 flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-3">
            {profile?.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={profile.avatar_url} alt="" className="h-11 w-11 rounded-full object-cover" />
            ) : (
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-linear-to-br from-violet-600 to-blue-600 text-lg font-bold text-white">
                {(profile?.name || profile?.username || "M").slice(0, 1).toUpperCase()}
              </span>
            )}
            <div className="min-w-0">
              <h2 id="account-drawer-title" className="truncate font-semibold">{profile?.name || "Maestra Vibe"}</h2>
              {profile?.username ? <p className="truncate text-sm text-violet-200/70">@{profile.username}</p> : null}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close menu" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
            <X className="h-5 w-5" />
          </button>
        </header>

        <nav className="space-y-5 overflow-y-auto" aria-label="Account navigation">
          <DrawerGroup title="Main">
            <DrawerLink href="/" onClose={onClose} icon={<House />} label="Home" />
            <DrawerLink href="/discover" onClose={onClose} icon={<Compass />} label="Discover" />
            <DrawerLink href="/market" onClose={onClose} icon={<ShoppingBag />} label="Maestra Market" />
          </DrawerGroup>
          <DrawerGroup title="Connections">
            <DrawerLink href="/inbox" onClose={onClose} icon={<Inbox />} label="Inbox" />
            <DrawerLink href="/notifications" onClose={onClose} icon={<Bell />} label="Notifications" />
          </DrawerGroup>
          <DrawerGroup title="Creator">
            <DrawerLink href={profile?.username ? `/${profile.username}` : "/login"} onClose={onClose} icon={<UserRound />} label="Profile" />
            <DrawerLink href={profile?.username ? `/${profile.username}?edit=1` : "/login"} onClose={onClose} icon={<Plus />} label="Studio / Upload" />
          </DrawerGroup>
          <DrawerGroup title="Help">
            <DrawerLink href="/friends" onClose={onClose} icon={<CircleHelp />} label="Help / Training" />
            <DrawerLink href="/get-app" onClose={onClose} icon={<Download />} label="Install App" />
          </DrawerGroup>
          <DrawerGroup title="App">
            <button type="button" onClick={() => void shareApp()} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
              <Share2 className="h-5 w-5 text-violet-300" /> Share App
            </button>
          </DrawerGroup>
          <DrawerGroup title="Settings">
            <DrawerLink href="/settings" onClose={onClose} icon={<Settings />} label="Settings" />
          </DrawerGroup>
          {userId ? (
            <button type="button" onClick={() => void signOut()} className="mt-3 flex min-h-12 w-full items-center gap-3 rounded-xl bg-linear-to-r from-[#7c3aed] to-[#2563eb] px-3 text-left text-sm font-semibold text-white shadow-lg shadow-violet-950/30">
              <LogOut className="h-5 w-5" /> Log out
            </button>
          ) : (
            <Link href="/login" onClick={onClose} className="flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm font-medium text-violet-200 hover:bg-white/10">
              <LogOut className="h-5 w-5" /> Log in
            </Link>
          )}
        </nav>
        {error ? <p role="alert" className="mt-4 rounded-lg border border-pink-400/20 bg-pink-400/10 p-3 text-sm text-pink-100">{error}</p> : null}
        {notice ? <p role="status" className="mt-4 rounded-lg border border-violet-300/15 bg-violet-500/10 p-3 text-sm text-violet-200">{notice}</p> : null}
      </aside>
    </div>
  );
}

function DrawerGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">{title}</h3>
      <div className="space-y-1">{children}</div>
    </section>
  );
}

function DrawerLink({
  href,
  label,
  icon,
  onClose,
}: {
  href: string;
  label: string;
  icon: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <Link href={href} onClick={() => { window.setTimeout(onClose, 250); }} className="flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm font-medium text-[#e4e0f5] hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
      <span className="[&>svg]:h-5 [&>svg]:w-5 text-violet-300">{icon}</span>{label}
    </Link>
  );
}
