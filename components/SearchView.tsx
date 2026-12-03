"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Search, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Avatar, mediaOf, type Media } from "@/components/postUtils";

type Person = { id: string; username: string; name: string | null; bio: string | null; avatar_url: string | null };
type Hit = { id: string; user_id: string; title: string | null; body: string; image_url: string | null; media: Media[] | null; tags: string[] | null; profiles: { username: string; name: string | null; avatar_url: string | null } };
type Tab = "Top" | "Videos" | "People" | "Posts" | "Hashtags" | "Market";
type MarketProduct = { id: string; title: string; price: number; currency: string; image_url: string | null; url: string };

const tabs: Tab[] = ["Top", "Videos", "People", "Posts", "Hashtags", "Market"];
const RECENT_KEY = "mv-recent-searches";

export default function SearchView() {
  const router = useRouter();
  const [supabase] = useState(() => createClient());
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<Tab>("Top");
  const [people, setPeople] = useState<Person[]>([]);
  const [posts, setPosts] = useState<Hit[]>([]);
  const [market, setMarket] = useState<MarketProduct[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cursor, setCursor] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("q");
    queueMicrotask(() => {
      if (initial) setQ(initial);
      try {
        const stored = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
        if (Array.isArray(stored)) setRecent(stored.filter((item): item is string => typeof item === "string").slice(0, 8));
      } catch {
        setRecent([]);
      }
    });
  }, []);

  const term = useMemo(() => q.trim().replace(/^#/, "").replace(/[,(){}"%*\\]/g, " ").trim().slice(0, 60), [q]);
  const tag = term.toLowerCase().replace(/[^a-z0-9_]/g, "");

  useEffect(() => {
    abortRef.current?.abort();
    if (term.length < 2) {
      queueMicrotask(() => {
        setPeople([]);
        setPosts([]);
        setMarket([]);
        setBusy(false);
        setError("");
        setCursor(0);
        setHasMore(false);
      });
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    const timer = window.setTimeout(async () => {
      setBusy(true);
      setError("");
      try {
        const [{ data: authData }] = await Promise.all([supabase.auth.getUser()]);
        const userId = authData.user?.id ?? null;
        const [p, s] = await Promise.all([
          supabase.from("profiles").select("id,username,name,bio,avatar_url").eq("discoverable", true).or(`username.ilike.%${term}%,name.ilike.%${term}%`).limit(30),
          supabase.from("posts").select("id,user_id,title,body,image_url,media,tags,profiles!posts_user_id_fkey!inner(username,name,avatar_url,discoverable)").eq("profiles.discoverable", true).or([`title.ilike.%${term}%`, `body.ilike.%${term}%`, tag ? `tags.cs.{${tag}}` : ""].filter(Boolean).join(",")).order("created_at", { ascending: false }).range(0, 29),
        ]);
        if (controller.signal.aborted) return;
        if (p.error || s.error) throw new Error((p.error ?? s.error)!.message);
        let nextPeople = (p.data ?? []) as Person[];
        let nextPosts = (s.data ?? []) as unknown as Hit[];
        if (userId) {
          const { data: blocked } = await supabase.from("user_blocks").select("blocked_id").eq("blocker_id", userId);
          const blockedIds = new Set((blocked ?? []).map((row) => row.blocked_id as string));
          nextPeople = nextPeople.filter((person) => !blockedIds.has(person.id));
          nextPosts = nextPosts.filter((post) => !blockedIds.has(post.user_id));
        }
        setPeople(nextPeople);
        setPosts(nextPosts);
        setCursor(nextPosts.length);
        setHasMore(nextPosts.length === 30);

        if (tab === "Market") {
          const response = await fetch("/api/market/products", { signal: controller.signal });
          const result = await response.json() as { items?: MarketProduct[]; error?: string };
          if (!response.ok) throw new Error(result.error || "Market search could not be loaded.");
          setMarket((result.items ?? []).filter((item) => item.title.toLowerCase().includes(term.toLowerCase())));
        }
      } catch (loadError) {
        if (!controller.signal.aborted) setError(loadError instanceof Error ? loadError.message : "Search could not be completed.");
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [term, tag, supabase, tab, retryKey]);

  const saveRecent = (value: string) => {
    const clean = value.trim();
    if (!clean) return;
    const next = [clean, ...recent.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
    setRecent(next);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* local-only */ }
  };

  const loadMore = async () => {
    if (!hasMore || loadingMore) return;
    setLoadingMore(true);
    const { data, error: pageError } = await supabase
      .from("posts")
      .select("id,user_id,title,body,image_url,media,tags,profiles!posts_user_id_fkey!inner(username,name,avatar_url,discoverable)")
      .eq("profiles.discoverable", true)
      .or([`title.ilike.%${term}%`, `body.ilike.%${term}%`, tag ? `tags.cs.{${tag}}` : ""].filter(Boolean).join(","))
      .order("created_at", { ascending: false })
      .range(cursor, cursor + 29);
    if (pageError) setError(pageError.message);
    else {
      const page = (data ?? []) as unknown as Hit[];
      setPosts((current) => {
        const ids = new Set(current.map((item) => item.id));
        return [...current, ...page.filter((item) => !ids.has(item.id))];
      });
      setCursor((value) => value + page.length);
      setHasMore(page.length === 30);
    }
    setLoadingMore(false);
  };

  const visiblePosts = useMemo(() => {
    if (tab === "Videos") return posts.filter((post) => mediaOf(post)[0]?.type === "video");
    if (tab === "Hashtags") return posts.filter((post) => (post.tags ?? []).some((item) => item.toLowerCase().includes(tag)));
    if (tab === "Posts") return posts;
    return posts;
  }, [posts, tab, tag]);

  return (
    <main className="mx-auto min-h-screen max-w-2xl px-3 py-4 pb-24">
      <div className="mb-3 flex items-center gap-2">
        <button type="button" onClick={() => router.back()} aria-label="Back" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"><ArrowLeft className="h-5 w-5" /></button>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-4 top-3.5 h-5 w-5 text-[#aaa5c7]" aria-hidden="true" />
          <input autoFocus enterKeyHint="search" value={q} onChange={(event) => setQ(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") saveRecent(q); }} placeholder="Search Maestra Vibe" className="h-12 w-full rounded-full border border-white/[0.08] bg-[#110f2e] pl-11 pr-11 text-base text-white outline-none placeholder:text-[#9b96b7] focus:border-violet-400 focus:ring-2 focus:ring-violet-300/40" />
          {q ? <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-full text-[#b5afcf] hover:bg-white/10"><X className="h-4 w-4" /></button> : null}
        </div>
      </div>
      {term.length < 2 && recent.length ? (
        <section className="mb-4 rounded-xl border border-white/[0.08] bg-[#110f2e] p-3">
          <div className="mb-2 flex items-center justify-between"><h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#b5afcf]">Recent</h2><button type="button" onClick={() => { setRecent([]); try { localStorage.removeItem(RECENT_KEY); } catch { /* local-only */ } }} className="min-h-11 px-2 text-xs text-violet-200">Clear</button></div>
          <div className="flex flex-wrap gap-2">{recent.map((item) => <button key={item} type="button" onClick={() => setQ(item)} className="min-h-11 rounded-full border border-white/10 px-4 text-sm text-[#d8d3f5]">{item}</button>)}</div>
        </section>
      ) : null}
      <div className="-mx-3 mb-4 flex gap-1 overflow-x-auto px-3">{tabs.map((item) => <button key={item} type="button" onClick={() => setTab(item)} className={`min-h-11 shrink-0 rounded-full px-4 text-sm ${tab === item ? "bg-gradient-to-r from-violet-600 to-blue-600 text-white" : "border border-white/[0.08] text-[#c9c4e8]"}`}>{item}</button>)}</div>
      {error ? <div role="alert" className="mb-3 rounded-xl border border-pink-400/20 bg-pink-400/10 p-3 text-sm text-pink-100">{error}<button type="button" onClick={() => setRetryKey((value) => value + 1)} className="ml-3 min-h-11 rounded-lg px-3 underline">Retry</button></div> : null}
      {busy ? <div role="status" className="space-y-2">{[0,1,2].map((item) => <div key={item} className="h-20 animate-pulse rounded-xl border border-white/[0.08] bg-[#110f2e]" />)}</div> : null}
      {!busy && term.length >= 2 ? (
        <div className="space-y-2">
          {(tab === "People" || tab === "Top") ? people.map((person) => <Link key={person.id} href={`/${person.username}`} onClick={() => saveRecent(q)} className="flex min-h-16 items-center gap-3 rounded-xl border border-white/[0.08] bg-[#110f2e] p-3"><Avatar p={person} size="h-12 w-12" /><span className="min-w-0"><span className="block truncate font-semibold text-white">{person.name || person.username}</span><span className="block truncate text-sm text-[#aaa5c7]">@{person.username}</span></span></Link>) : null}
          {(tab === "Posts" || tab === "Videos" || tab === "Hashtags" || tab === "Top") ? visiblePosts.map((post) => {
            const media = mediaOf(post)[0];
            return <Link key={post.id} href={`/p/${post.id}`} onClick={() => saveRecent(q)} className="flex gap-3 rounded-xl border border-white/[0.08] bg-[#110f2e] p-3"><div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-black">{media?.url ? <img src={media.url} alt="" className="h-full w-full object-cover" /> : null}</div><span className="min-w-0"><span className="block truncate font-semibold text-white">{post.title || post.body.slice(0, 60) || "Post"}</span><span className="line-clamp-2 text-sm text-[#aaa5c7]">{post.body}</span><span className="text-xs text-[#9b96b7]">@{post.profiles.username}</span></span></Link>;
          }) : null}
          {tab === "Market" ? market.map((product) => <a key={product.id} href={product.url} target="_blank" rel="noopener noreferrer" className="flex gap-3 rounded-xl border border-white/[0.08] bg-[#110f2e] p-3">{product.image_url ? <img src={product.image_url} alt="" className="h-16 w-16 rounded-lg object-cover" /> : null}<span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-white">{product.title}</span><span className="mt-1 text-xs text-violet-200">{product.currency} {product.price}</span></span></a>) : null}
          {((tab === "People" && !people.length) || ((tab === "Posts" || tab === "Videos" || tab === "Hashtags") && !visiblePosts.length) || (tab === "Market" && !market.length) || (tab === "Top" && !people.length && !visiblePosts.length)) ? <div className="rounded-xl border border-white/[0.08] bg-[#110f2e] py-10 text-center text-sm text-[#aaa5c7]">No Maestra results found.</div> : null}
          {hasMore && tab !== "Market" ? <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className="mx-auto flex min-h-11 rounded-full border border-white/10 px-5 text-sm text-[#d8d3f5] disabled:opacity-50">{loadingMore ? "Loading..." : "Load more"}</button> : null}
        </div>
      ) : null}
    </main>
  );
}
