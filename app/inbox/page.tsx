"use client";

import { useTypingIndicator } from "@/lib/useTypingIndicator";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Ban, Check, CheckCheck, Copy, CornerUpLeft, Download, Flag, Forward, ImagePlus, MessageCircle, Mic, Phone, Send, Smile, SquarePen, Sticker, UserPlus, Users, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useOverlayHistory } from "@/lib/useOverlayHistory";
import StatusBar from "@/components/StatusBar";
import { subscribeWithRecovery } from "@/lib/supabase/realtime";
import { compressImage } from "@/lib/media/compress";
import { useCurrentUser } from "@/components/CurrentUserContext";
import { requestActivityPush } from "@/lib/notifications/client";
import dynamic from "next/dynamic";
import type { EmojiClickData, EmojiStyle, Theme } from "emoji-picker-react";
import { STICKERS, stickerOf, stickerToken } from "@/lib/stickers";
import VoiceMessagePlayer from "@/components/VoiceMessagePlayer";
import ChatMediaViewer from "@/components/ChatMediaViewer";
import {
  createZip,
  getCachedMedia,
  getCachedMessages,
  saveCachedMedia,
  saveCachedMessages,
  type CachedMessage,
} from "@/lib/inbox/local-store";

type Person = { id: string; username: string; name: string | null; avatar_url: string | null };
type GroupMember = Person & { role: "owner" | "admin" | "member" };
type InboxSummary = {
  conversation_id: string;
  participant_one: string | null;
  participant_two: string | null;
  last_message_at: string;
  last_body: string | null;
  last_image_url: string | null;
  last_sender_id: string | null;
  unread_count: number;
  conversation_type?: "direct" | "group";
  group_name?: string | null;
  group_photo_url?: string | null;
  member_count?: number;
  last_video_url?: string | null;
};
type Message = CachedMessage & {
  video_url?: string | null;
  reply_to_message_id?: string | null;
};
type MediaViewerState = { src: string; type: "image" | "video"; label: string };

const fieldClass = "w-full rounded-2xl border border-white/10 bg-zinc-900 px-4 py-3 text-sm text-white outline-none placeholder:text-zinc-500 focus:border-violet-400";
const avatarLabel = (person: Person) => (person.name || person.username).slice(0, 1).toUpperCase();
const formatMessageTime = (date: string) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(date));
const EmojiPicker = dynamic(() => import("emoji-picker-react"), {
  ssr: false,
  loading: () => <div className="h-[340px] animate-pulse rounded-xl bg-white/[0.04]" />,
});

async function uploadChatImage(image: Blob, purpose: "chat-image" | "chat-group-image" = "chat-image") {
  const form = new FormData();
  form.append("purpose", purpose);
  form.append("file", image, "message.webp");
  const response = await fetch("/api/upload", { method: "POST", body: form });
  const result = await response.json() as { publicUrl?: string; error?: string };
  if (!response.ok || !result.publicUrl) throw new Error(result.error ?? "Image upload failed.");
  return result.publicUrl;
}

async function uploadChatVoice(voice: Blob) {
  const form = new FormData();
  form.append("purpose", "chat-voice");
  form.append("file", voice, "voice-message.webm");
  const response = await fetch("/api/upload", { method: "POST", body: form });
  const result = await response.json() as { publicUrl?: string; error?: string };
  if (!response.ok || !result.publicUrl) throw new Error(result.error ?? "Voice message upload failed.");
  return result.publicUrl;
}

async function uploadChatVideo(video: Blob) {
  const form = new FormData();
  form.append("purpose", "chat-video");
  form.append("file", video, "message-video.webm");
  const response = await fetch("/api/upload", { method: "POST", body: form });
  const result = await response.json() as { publicUrl?: string; error?: string };
  if (!response.ok || !result.publicUrl) throw new Error(result.error ?? "Video upload failed.");
  return result.publicUrl;
}

function readVideoDuration(file: File) {
  return new Promise<number>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      if (!Number.isFinite(video.duration)) reject(new Error("Could not read the video duration."));
      else resolve(video.duration);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Choose a valid MP4 or WebM video."));
    };
    video.src = url;
  });
}

export default function InboxPage() {
  const [supabase] = useState(() => createClient());
  const router = useRouter();
  const currentUser = useCurrentUser();
  const userId = currentUser.userId;
  const [summaries, setSummaries] = useState<InboxSummary[]>([]);
  const summariesRef = useRef(summaries);
  useLayoutEffect(() => {
  summariesRef.current = summaries;
}, [summaries]);
  const [people, setPeople] = useState<Record<string, Person>>({});
  const [friends, setFriends] = useState<Person[]>([]);
  const [suggestions, setSuggestions] = useState<Person[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [readMessageIds, setReadMessageIds] = useState<Set<string>>(() => new Set());
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [inboxTab, setInboxTab] = useState<"Messages" | "Status">("Messages");
  const [searchResults, setSearchResults] = useState<Person[]>([]);
  const [draft, setDraft] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState<string | null>(null);
  const [voiceFile, setVoiceFile] = useState<Blob | null>(null);
  const [voicePreview, setVoicePreview] = useState<string | null>(null);
  const [localMediaUrls, setLocalMediaUrls] = useState<Record<string, string>>({});
  const [localMediaTypes, setLocalMediaTypes] = useState<Record<string, string>>({});
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [waveform, setWaveform] = useState<number[]>([]);
  const [picker, setPicker] = useState<"emoji" | "sticker" | null>(null);
  const [exporting, setExporting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [communityLoading, setCommunityLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const [sendStage, setSendStage] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [followingBusyId, setFollowingBusyId] = useState<string | null>(null);
  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupMemberIds, setGroupMemberIds] = useState<string[]>([]);
  const [groupPhotoFile, setGroupPhotoFile] = useState<File | null>(null);
  const [groupPhotoPreview, setGroupPhotoPreview] = useState<string | null>(null);
  const [groupMembers, setGroupMembers] = useState<Record<string, GroupMember[]>>({});
  const [groupRoles, setGroupRoles] = useState<Record<string, string>>({});
  const [groupManagementOpen, setGroupManagementOpen] = useState(false);
  const [groupCreating, setGroupCreating] = useState(false);
  const [mediaViewer, setMediaViewer] = useState<MediaViewerState | null>(null);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [forwardingMessage, setForwardingMessage] = useState<Message | null>(null);
  const [blockedPeer, setBlockedPeer] = useState(false);
  const [blockedByPeer, setBlockedByPeer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [realtimeDisconnected, setRealtimeDisconnected] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<HTMLTextAreaElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const handledMessageRequest = useRef<string | null>(null);
  const localMediaUrlsRef = useRef<Record<string, string>>({});
  const recorderRef = useRef<MediaRecorder | null>(null);
  const sendingRef = useRef(false);
  const sendRequestRef = useRef<{ fingerprint: string; id: string } | null>(null);
  const forwardRequestRef = useRef<{ fingerprint: string; id: string } | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const waveformFrameRef = useRef<number | null>(null);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingLimitRef = useRef<number | null>(null);
  const recordingStartedAtRef = useRef<number>(0);
  const chunksRef = useRef<Blob[]>([]);
  const cancelRecordingRef = useRef(false);
  const recordingHeldRef = useRef(false);
  const recordingStartingRef = useRef(false);
  const groupCreatingRef = useRef(false);
  const selectedConversationRef = useRef<string | null>(null);
  const loadSummariesRef = useRef<() => Promise<void>>(async () => undefined);
  const selectedSummary = summaries.find((summary) => summary.conversation_id === selectedConversationId) ?? null;
  useLayoutEffect(() => {
  selectedConversationRef.current = selectedConversationId;
}, [selectedConversationId]);
  const otherId = selectedSummary
    ? selectedSummary.participant_one === userId ? selectedSummary.participant_two : selectedSummary.participant_one
    : null;
  const otherPerson = otherId ? people[otherId] : null;
  const selectedIsGroup = selectedSummary?.conversation_type === "group";
  const selectedGroupMembers = selectedConversationId ? groupMembers[selectedConversationId] ?? [] : [];
  const selectedGroupRole = selectedConversationId ? groupRoles[selectedConversationId] : undefined;
  const selectedChatTitle = selectedIsGroup
    ? selectedSummary?.group_name || "Group conversation"
    : otherPerson?.name || otherPerson?.username || "Conversation";
  const groupCandidates = useMemo(() => {
    const unique = new Map<string, Person>();
    [...friends, ...suggestions, ...searchResults].forEach((person) => {
      if (person.id !== userId) unique.set(person.id, person);
    });
    return [...unique.values()];
  }, [friends, searchResults, suggestions, userId]);
  const inboxLoading = !currentUser.ready || (!!userId && loading);

  const loadCommunity = useCallback(async () => {
    if (!currentUser.ready) return;
    if (!userId) {
      setFriends([]);
      setSuggestions([]);
      setCommunityLoading(false);
      return;
    }

    setCommunityLoading(true);
    const [followingResult, followersResult] = await Promise.all([
      supabase.from("follows").select("followed_id").eq("follower_id", userId),
      supabase.from("follows").select("follower_id").eq("followed_id", userId),
    ]);

    const relationshipError = followingResult.error ?? followersResult.error;
    if (relationshipError) {
      setError(relationshipError.message);
      setCommunityLoading(false);
      return;
    }

    const followedIds = new Set((followingResult.data ?? []).map((row) => row.followed_id as string));
    const followerIds = new Set((followersResult.data ?? []).map((row) => row.follower_id as string));
    const mutualIds = [...followedIds].filter((id) => followerIds.has(id));
    const [friendsResult, profilesResult] = await Promise.all([
      mutualIds.length
        ? supabase.from("profiles").select("id,username,name,avatar_url").in("id", mutualIds)
        : Promise.resolve({ data: [], error: null }),
      supabase.from("profiles").select("id,username,name,avatar_url").neq("id", userId).order("created_at", { ascending: false }).limit(40),
    ]);
    const profileError = friendsResult.error ?? profilesResult.error;
    if (profileError) {
      setError(profileError.message);
      setCommunityLoading(false);
      return;
    }

    const mutualFriends = (friendsResult.data ?? []) as Person[];
    const profiles = (profilesResult.data ?? []) as Person[];
    setFriends(mutualFriends);
    setSuggestions(profiles.filter((person) => !followedIds.has(person.id)).slice(0, 6));
    setPeople((current) => ({
      ...current,
      ...Object.fromEntries([...mutualFriends, ...profiles].map((person) => [person.id, person])),
    }));
    setCommunityLoading(false);
  }, [currentUser.ready, supabase, userId]);

  const loadSummaries = useCallback(async () => {
    if (!userId) return;
    const { data, error: summaryError } = await supabase.rpc("get_inbox_conversation_summaries");
    if (summaryError) {
      setError(summaryError.message);
      setSummaries([]);
      setLoading(false);
      return;
    }

    const rows = (data ?? []) as InboxSummary[];
    setSummaries(rows);
    const groupIds = rows.filter((row) => row.conversation_type === "group").map((row) => row.conversation_id);
    let memberRows: Array<{ conversation_id: string; user_id: string; role: "owner" | "admin" | "member" }> = [];
    if (groupIds.length) {
      const { data: memberships, error: membershipError } = await supabase
        .from("conversation_members")
        .select("conversation_id,user_id,role")
        .in("conversation_id", groupIds);
      if (membershipError) setError(membershipError.message);
      else memberRows = memberships ?? [];
    }
    const ids = [...new Set([
      ...rows.flatMap((row) => [row.participant_one, row.participant_two]),
      ...memberRows.map((member) => member.user_id),
    ])].filter((id): id is string => !!id && id !== userId);
    const { data: profiles, error: profilesError } = ids.length
      ? await supabase.from("profiles").select("id,username,name,avatar_url").in("id", ids)
      : { data: [], error: null };
    if (profilesError) setError(profilesError.message);
    else {
      const profileRows = (profiles ?? []) as Person[];
      const profileById = new Map(profileRows.map((person) => [person.id, person]));
      setPeople((current) => ({
        ...current,
        ...Object.fromEntries(profileRows.map((person) => [person.id, person])),
      }));
      const membersByConversation: Record<string, GroupMember[]> = {};
      memberRows.forEach((member) => {
        const person = profileById.get(member.user_id);
        if (person) membersByConversation[member.conversation_id] = [
          ...(membersByConversation[member.conversation_id] ?? []),
          { ...person, role: member.role },
        ];
      });
      setGroupMembers(membersByConversation);
      setGroupRoles(Object.fromEntries(memberRows
        .filter((member) => member.user_id === userId)
        .map((member) => [member.conversation_id, member.role])));
    }
    setLoading(false);
  }, [supabase, userId]);
  useLayoutEffect(() => {
  loadSummariesRef.current = loadSummaries;
}, [loadSummaries]);

  const loadMessages = useCallback(async (conversationId: string) => {
    let cachedRows: Message[] = [];
    let messageCacheReady = true;
    try {
      cachedRows = await getCachedMessages(conversationId);
      setMessages(cachedRows);
    } catch (cacheError) {
      messageCacheReady = false;
      setError(cacheError instanceof Error ? cacheError.message : "Could not read local chat history.");
    }

    const { data, error: messagesError } = await supabase
      .from("messages")
      .select("id,conversation_id,sender_id,body,image_url,voice_url,video_url,reply_to_message_id,created_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true })
      .limit(200);
    if (messagesError) {
      setError(cachedRows.length
        ? "You are offline. Showing chat history saved on this device."
        : messagesError.message);
      return;
    }

    let rows = (data ?? []) as Message[];
    const merged = new Map(cachedRows.map((message) => [message.id, message]));
    rows.forEach((message) => merged.set(message.id, message));
    rows = [...merged.values()].sort((left, right) => left.created_at.localeCompare(right.created_at));
    setMessages(rows);
    try {
      await saveCachedMessages(rows);
    } catch (cacheError) {
      messageCacheReady = false;
      setError(cacheError instanceof Error ? cacheError.message : "Could not save chat history on this device.");
    }

    for (const message of rows) {
      const mediaUrl = message.voice_url ?? message.video_url ?? message.image_url;

      let cachedMedia = null;
      try {
        cachedMedia = await getCachedMedia(message.id);
      } catch (cacheError) {
        setError(cacheError instanceof Error ? cacheError.message : "Could not read local chat media.");
      }

      if (!cachedMedia && mediaUrl) {
        try {
          const remoteIsChatMedia = mediaUrl.includes("/chat-media/");
          const response = await fetch(remoteIsChatMedia ? `/api/chat/media/${message.id}` : mediaUrl);
          if (!response.ok) throw new Error("A shared media file could not be downloaded.");
          const blob = await response.blob();
          await saveCachedMedia(message.id, blob);
          cachedMedia = { messageId: message.id, blob, mimeType: blob.type };
        } catch (mediaError) {
          setError(mediaError instanceof Error ? mediaError.message : "A shared media file could not be saved on this device.");
        }
      }

      if (cachedMedia) {
        const cachedMimeType = cachedMedia.mimeType || cachedMedia.blob.type;
        setLocalMediaTypes((current) => ({ ...current, [message.id]: cachedMimeType }));
        if (!localMediaUrlsRef.current[message.id]) {
          const localUrl = URL.createObjectURL(cachedMedia.blob);
          localMediaUrlsRef.current = { ...localMediaUrlsRef.current, [message.id]: localUrl };
          setLocalMediaUrls(localMediaUrlsRef.current);
        }
        if (messageCacheReady && message.sender_id !== userId && mediaUrl?.includes("/chat-media/")) {
          try {
            const response = await fetch("/api/chat/media/delivered", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ messageId: message.id }),
            });
            if (!response.ok) {
              const result = await response.json() as { error?: string };
              throw new Error(result.error ?? "Could not delete the delivered media copy.");
            }
            const deliveredMessage = {
              ...message,
              body: message.body || (message.voice_url ? "Voice message" : message.video_url ? "Video" : "Photo"),
              image_url: null,
              voice_url: null,
              video_url: null,
            };
            rows = rows.map((row) => row.id === message.id ? deliveredMessage : row);
            await saveCachedMessages([deliveredMessage]);
            setMessages(rows);
          } catch (deliveryError) {
            setError(deliveryError instanceof Error ? deliveryError.message : "Could not remove the delivered server copy.");
          }
        }
      }
    }

    const ids = (data ?? []).map((message) => (message as Message).id);
    if (!ids.length) {
      setReadMessageIds(new Set());
      return;
    }

    const { data: receipts, error: receiptsError } = await supabase
      .from("message_reads")
      .select("message_id,reader_id")
      .eq("conversation_id", conversationId)
      .in("message_id", ids);
    if (receiptsError) {
      setError(receiptsError.message);
      return;
    }

    const readIds = new Set((receipts ?? [])
      .filter((receipt) => receipt.reader_id !== userId)
      .map((receipt) => receipt.message_id as string));
    setReadMessageIds(readIds);
    const existingReadIds = new Set((receipts ?? []).map((receipt) => receipt.message_id as string));
    const unreadIncoming = rows.filter((message) => message.sender_id !== userId && !existingReadIds.has(message.id));
    if (unreadIncoming.length) {
      const { error: readError } = await supabase.from("message_reads").upsert(
        unreadIncoming.map((message) => ({
          conversation_id: conversationId,
          message_id: message.id,
          reader_id: userId,
        })),
        { onConflict: "message_id,reader_id", ignoreDuplicates: true }
      );
      if (readError) setError(readError.message);
      else {
        void loadSummaries();
      }
    }
  }, [loadSummaries, supabase, userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadCommunity();
  }, [loadCommunity]);

  useEffect(() => {
    if (!userId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadSummaries();
    const unsubscribe = subscribeWithRecovery({
      supabase,
      channelName: `inbox-${userId}`,
      configure: (channel) => channel
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, (payload) => {
        const row = payload.new as Partial<Message>;
        if (!row.id || !row.conversation_id || !row.sender_id || !row.created_at) return;
        const incoming = row as Message;
        const selected = selectedConversationRef.current;
        if (!summariesRef.current.some((summary) => summary.conversation_id === incoming.conversation_id)) {
          void loadSummariesRef.current();
        }
        setSummaries((current) => current.map((summary) => summary.conversation_id !== incoming.conversation_id ? summary : {
          ...summary,
          last_message_at: incoming.created_at,
          last_body: incoming.body,
          last_image_url: incoming.image_url,
          last_sender_id: incoming.sender_id,
          unread_count: summary.unread_count + (incoming.sender_id !== userId && selected !== incoming.conversation_id ? 1 : 0),
        }).sort((left, right) => right.last_message_at.localeCompare(left.last_message_at)));
        if (selected === incoming.conversation_id) {
          if (incoming.sender_id !== userId && document.visibilityState === "visible") {
            void supabase.from("message_reads").upsert(
              [{ conversation_id: incoming.conversation_id, message_id: incoming.id, reader_id: userId }],
              { onConflict: "message_id,reader_id", ignoreDuplicates: true },
            ).then(({ error: readError }) => {
              if (readError) console.error("Could not mark message as read.", readError.message);
            });
          }
          void saveCachedMessages([incoming]).catch((cacheError: unknown) => {
            setError(cacheError instanceof Error ? cacheError.message : "Could not save chat history on this device.");
          });
          setMessages((current) => {
            if (current.some((message) => message.id === incoming.id)) return current;
            const pendingIndex = incoming.sender_id === userId
              ? current.findIndex((message) => message.id.startsWith("pending:") && message.sender_id === userId && message.body === incoming.body)
              : -1;
            const next = [...current];
            if (pendingIndex >= 0) next[pendingIndex] = incoming;
            else next.push(incoming);
            return next.sort((left, right) => left.created_at.localeCompare(right.created_at));
          });
        }
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "message_reads" }, (payload) => {
        const row = payload.new as { conversation_id?: string; reader_id?: string; message_id?: string };
        const seenMessageId = row.message_id;
        if (seenMessageId && row.conversation_id && row.reader_id !== userId && selectedConversationRef.current === row.conversation_id) {
          setReadMessageIds((current) => (current.has(seenMessageId) ? current : new Set(current).add(seenMessageId)));
          return;
        }
        if (row.reader_id !== userId || !row.conversation_id) return;
        setSummaries((current) => current.map((summary) => summary.conversation_id === row.conversation_id
          ? { ...summary, unread_count: Math.max(0, summary.unread_count - 1) }
          : summary));
      }),
      onDisconnected: () => setRealtimeDisconnected(true),
      onReconnected: () => setRealtimeDisconnected(false),
    });
    return unsubscribe;
  }, [loadSummaries, supabase, userId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  useEffect(() => {
    if (imagePreview) return () => URL.revokeObjectURL(imagePreview);
  }, [imagePreview]);

  useEffect(() => {
    if (videoPreview) return () => URL.revokeObjectURL(videoPreview);
  }, [videoPreview]);

  useEffect(() => {
    if (groupPhotoPreview) return () => URL.revokeObjectURL(groupPhotoPreview);
  }, [groupPhotoPreview]);

  useEffect(() => {
    if (voicePreview) return () => URL.revokeObjectURL(voicePreview);
  }, [voicePreview]);

  useEffect(() => () => {
    Object.values(localMediaUrlsRef.current).forEach(URL.revokeObjectURL);
    if (waveformFrameRef.current !== null) cancelAnimationFrame(waveformFrameRef.current);
    if (recordingTimerRef.current !== null) window.clearInterval(recordingTimerRef.current);
    if (recordingLimitRef.current !== null) window.clearTimeout(recordingLimitRef.current);
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    if (audioContextRef.current && audioContextRef.current.state !== "closed") void audioContextRef.current.close();
  }, []);

  useEffect(() => {
    const username = search.trim().replace(/^@/, "").replace(/[^a-zA-Z0-9_.-]/g, "");
    if (username.length < 2 || !userId) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      const { data, error: searchError } = await supabase
        .from("profiles")
        .select("id,username,name,avatar_url")
        .ilike("username", `%${username}%`)
        .neq("id", userId)
        .limit(8);
      if (!active) return;
      if (searchError) setError(searchError.message);
      setSearchResults((data ?? []) as Person[]);
      setSearching(false);
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search, supabase, userId]);

  const openConversation = useCallback((conversationId: string, senderId?: string) => {
    sendRequestRef.current = null;
    setMessages([]);
    setReadMessageIds(new Set());
    setSelectedConversationId(conversationId);
    void loadMessages(conversationId);
    setBlockedPeer(false);
    setBlockedByPeer(false);
    const summary = summariesRef.current.find((item) => item.conversation_id === conversationId);
    const peerId = summary?.conversation_type === "group" || !summary
      ? null
      : summary.participant_one === userId ? summary.participant_two : summary.participant_one;
    if (userId && peerId) {
      void Promise.all([
        supabase.from("user_blocks").select("blocker_id").eq("blocker_id", userId).eq("blocked_id", peerId).maybeSingle(),
        supabase.from("user_blocks").select("blocker_id").eq("blocker_id", peerId).eq("blocked_id", userId).maybeSingle(),
      ]).then(([outgoing, incoming]) => {
        if (outgoing.error || incoming.error) {
          setError(outgoing.error?.message ?? incoming.error?.message ?? "Could not verify block status.");
          return;
        }
        setBlockedPeer(Boolean(outgoing.data));
        setBlockedByPeer(Boolean(incoming.data));
      });
    }
    if (userId && senderId) {
      void supabase.from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("recipient_id", userId)
        .eq("actor_id", senderId)
        .eq("type", "message")
        .is("read_at", null)
        .then(({ error: notificationError }) => {
          if (notificationError) setError(notificationError.message);
        });
    } else if (userId) {
      void supabase.from("messages").select("id").eq("conversation_id", conversationId).limit(500)
        .then(({ data: rows, error: messageIdsError }) => {
          if (messageIdsError) {
            setError(messageIdsError.message);
            return;
          }
          const messageIds = (rows ?? []).map((row) => row.id as string);
          if (!messageIds.length) return;
          void supabase.from("notifications")
            .update({ read_at: new Date().toISOString() })
            .eq("recipient_id", userId)
            .eq("type", "message")
            .is("read_at", null)
            .in("message_id", messageIds)
            .then(({ error: notificationError }) => {
              if (notificationError) setError(notificationError.message);
            });
        });
    }
  }, [loadMessages, supabase, userId]);

  const startConversation = useCallback(async (person: Person) => {
    if (!userId || person.id === userId) return;
    setError(null);
    const [participantOne, participantTwo] = [userId, person.id].sort();
    const existing = summaries.find((summary) =>
      summary.participant_one === participantOne && summary.participant_two === participantTwo
    );
    if (existing) {
      openConversation(existing.conversation_id, person.id);
      setSearch("");
      setSearchResults([]);
      return;
    }
    const { data, error: createError } = await supabase
      .from("conversations")
      .insert({ participant_one: participantOne, participant_two: participantTwo })
      .select("id")
      .single();
    if (createError) {
      if (createError.code === "23505") {
        const { data: raced, error: raceError } = await supabase
          .from("conversations")
          .select("id")
          .eq("participant_one", participantOne)
          .eq("participant_two", participantTwo)
          .maybeSingle();
        if (raceError) setError(raceError.message);
        else if (raced) {
          await loadSummaries();
          openConversation(raced.id, person.id);
        } else setError("That conversation could not be opened. Refresh and try again.");
      } else setError(createError.message);
      return;
    }
    setPeople((current) => ({ ...current, [person.id]: person }));
    setSearch("");
    setSearchResults([]);
    await loadSummaries();
    openConversation(data.id, person.id);
  }, [loadSummaries, openConversation, summaries, supabase, userId]);

  const createGroupConversation = async () => {
    const name = groupName.trim();
    if (!userId || groupCreatingRef.current) return;
    if (!name || groupMemberIds.length < 2) {
      setError("Enter a group name and select at least two other people.");
      return;
    }
    groupCreatingRef.current = true;
    setGroupCreating(true);
    setError(null);
    try {
      const photo = groupPhotoFile ? await compressImage(groupPhotoFile, 150 * 1024) : null;
      const groupPhotoUrl = photo ? await uploadChatImage(photo, "chat-group-image") : null;
      const { data: conversationId, error: createError } = await supabase.rpc("create_group_conversation", {
        p_name: name,
        p_member_ids: groupMemberIds,
        p_photo_url: groupPhotoUrl,
      });
      if (createError) throw new Error(createError.message);
      if (typeof conversationId !== "string") throw new Error("The group was created but its conversation ID was not returned.");
      setGroupDialogOpen(false);
      setGroupName("");
      setGroupMemberIds([]);
      setGroupPhotoFile(null);
      setGroupPhotoPreview(null);
      await loadSummaries();
      openConversation(conversationId);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create the group.");
    } finally {
      groupCreatingRef.current = false;
      setGroupCreating(false);
    }
  };

  const toggleGroupMember = (personId: string) => {
    setGroupMemberIds((current) => current.includes(personId)
      ? current.filter((id) => id !== personId)
      : [...current, personId]);
  };

  const toggleBlockedPeer = async () => {
    if (!userId || !otherId || selectedIsGroup) return;
    const isBlocked = blockedPeer;
    const confirmed = window.confirm(isBlocked
      ? `Unblock ${otherPerson?.name || otherPerson?.username}?`
      : `Block ${otherPerson?.name || otherPerson?.username}? They will not be able to send messages in this direct chat.`);
    if (!confirmed) return;
    const query = supabase.from("user_blocks");
    const { error: blockError } = isBlocked
      ? await query.delete().eq("blocker_id", userId).eq("blocked_id", otherId)
      : await query.insert({ blocker_id: userId, blocked_id: otherId });
    if (blockError) {
      setError(blockError.message);
      return;
    }
    setBlockedPeer(!isBlocked);
    setError(isBlocked ? "User unblocked." : "User blocked.");
  };

  const changeGroupMemberRole = async (memberId: string, role: "admin" | "member") => {
    if (!selectedConversationId) return;
    const { error: roleError } = await supabase.rpc("set_group_member_role", {
      p_conversation_id: selectedConversationId,
      p_user_id: memberId,
      p_role: role,
    });
    if (roleError) {
      setError(roleError.message);
      return;
    }
    await loadSummaries();
  };

  const removeGroupMember = async (memberId: string) => {
    if (!selectedConversationId || !window.confirm("Remove this member from the group?")) return;
    const { error: removeError } = await supabase.rpc("remove_group_member", {
      p_conversation_id: selectedConversationId,
      p_user_id: memberId,
    });
    if (removeError) {
      setError(removeError.message);
      return;
    }
    if (memberId === userId) {
      setGroupManagementOpen(false);
      setSelectedConversationId(null);
    }
    await loadSummaries();
  };

  useEffect(() => {
    if (!currentUser.ready || !userId || loading) return;
    const requestedUserId = new URLSearchParams(window.location.search).get("user");
    if (!requestedUserId || requestedUserId === userId || handledMessageRequest.current === requestedUserId) return;
    handledMessageRequest.current = requestedUserId;

    const openRequestedConversation = async () => {
      const { data: person, error: profileError } = await supabase
        .from("profiles")
        .select("id,username,name,avatar_url")
        .eq("id", requestedUserId)
        .maybeSingle();
      if (profileError) setError(profileError.message);
      else if (person) {
        await startConversation(person as Person);
      } else {
        setError("This profile is no longer available.");
      }
      router.replace("/inbox", { scroll: false });
    };
    void openRequestedConversation();
  }, [currentUser.ready, loading, router, startConversation, supabase, userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (new URLSearchParams(window.location.search).has("status")) setInboxTab("Status");
  }, []);

  const followPerson = async (person: Person) => {
    if (!userId || followingBusyId) return;
    setFollowingBusyId(person.id);
    setError(null);
    const { error: followError } = await supabase.from("follows").insert({
      follower_id: userId,
      followed_id: person.id,
    });
    if (followError) {
      setError(followError.message);
    } else {
      const pushError = await requestActivityPush({ type: "follow", profileId: person.id });
      if (pushError) setError(pushError);
      await loadCommunity();
    }
    setFollowingBusyId(null);
  };

  const updateSearch = (value: string) => {
    setSearch(value);
    if (value.trim().replace(/^@/, "").replace(/[^a-zA-Z0-9_.-]/g, "").length < 2) setSearchResults([]);
  };

  const chooseImage = (file?: File) => {
    if (!file) return;
    if (voiceFile || videoFile || recording) {
      setError("Send or remove the current attachment before choosing another.");
      return;
    }
    if (file.type.startsWith("video/")) {
      void chooseVideo(file);
      return;
    }
    if (!file.type.startsWith("image/")) {
      setError("Choose an image or MP4/WebM video.");
      return;
    }
    setError(null);
    sendRequestRef.current = null;
    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
  };

  const chooseVideo = async (file?: File) => {
    if (!file) return;
    if (voiceFile || imageFile || recording) {
      setError("Send or remove the current attachment before choosing a video.");
      return;
    }
    if (!["video/mp4", "video/webm"].includes(file.type)) {
      setError("Choose an MP4 or WebM video.");
      return;
    }
    if (file.size > 2.5 * 1024 * 1024) {
      setError("Chat videos must be 2.5 MB or less.");
      return;
    }
    try {
      const duration = await readVideoDuration(file);
      if (duration > 30) {
        setError("Chat videos must be 30 seconds or shorter.");
        return;
      }
      setError(null);
      sendRequestRef.current = null;
      setVideoFile(file);
      setVideoPreview(URL.createObjectURL(file));
    } catch (videoError) {
      setError(videoError instanceof Error ? videoError.message : "Could not read the selected video.");
    }
  };

  const startRecording = async () => {
    if (recording || recordingStartingRef.current || recorderRef.current?.state === "recording") return;
    if (imageFile || videoFile) {
      setError("Send or remove the attachment before recording a voice message.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice recording is not supported by this browser.");
      return;
    }
    const mimeType = "audio/webm;codecs=opus";
    if (!MediaRecorder.isTypeSupported(mimeType)) {
      setError("This browser cannot record Opus audio in WebM.");
      return;
    }

    setError(null);
    recordingStartingRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStartingRef.current = false;
      if (!recordingHeldRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      recordingStreamRef.current = stream;
      const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 24_000 });
      recorderRef.current = recorder;
      chunksRef.current = [];
      recordingStartedAtRef.current = Date.now();
      const audioContext = new AudioContext();
      audioContextRef.current = audioContext;
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 64;
      audioContext.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      const drawWaveform = () => {
        analyser.getByteTimeDomainData(samples);
        const bars = Array.from({ length: 16 }, (_, index) => {
          const sample = samples[index * 2] ?? 128;
          return Math.max(12, Math.min(100, Math.abs(sample - 128) * 2.4));
        });
        setWaveform(bars);
        waveformFrameRef.current = requestAnimationFrame(drawWaveform);
      };
      void audioContext.resume();
      drawWaveform();
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => setError("Voice recording failed. Please try again.");
      recorder.onstop = () => {
        const voice = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (cancelRecordingRef.current) {
          cancelRecordingRef.current = false;
        } else if (voice.size) {
          sendRequestRef.current = null;
          setVoiceFile(voice);
          setVoicePreview(URL.createObjectURL(voice));
        }
        else setError("No audio was recorded. Hold the microphone button while speaking.");
        chunksRef.current = [];
        stream.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
        recorderRef.current = null;
        if (audioContext.state !== "closed") void audioContext.close();
        audioContextRef.current = null;
        if (waveformFrameRef.current !== null) cancelAnimationFrame(waveformFrameRef.current);
        waveformFrameRef.current = null;
        if (recordingTimerRef.current !== null) window.clearInterval(recordingTimerRef.current);
        if (recordingLimitRef.current !== null) window.clearTimeout(recordingLimitRef.current);
        recordingTimerRef.current = null;
        recordingLimitRef.current = null;
        recordingHeldRef.current = false;
        setRecording(false);
        setWaveform([]);
      };
      recorder.start(250);
      setRecording(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.floor((Date.now() - recordingStartedAtRef.current) / 1000));
      }, 250);
      recordingLimitRef.current = window.setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 120_000);
    } catch (recordingError) {
      recordingStartingRef.current = false;
      recordingHeldRef.current = false;
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
      setError(recordingError instanceof Error ? recordingError.message : "Could not access the microphone.");
    }
  };

  const stopRecording = () => {
    recordingHeldRef.current = false;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  };

  const cancelRecording = () => {
    recordingHeldRef.current = false;
    cancelRecordingRef.current = true;
    chunksRef.current = [];
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  };

  const exportConversation = async () => {
    if (!selectedConversationId || !userId || exporting) return;
    setExporting(true);
    setError(null);
    try {
      const history = await getCachedMessages(selectedConversationId);
      if (!history.length) throw new Error("There is no chat history saved on this device yet.");
      const attachments: Array<{ name: string; data: Uint8Array }> = [];
      const transcript: string[] = [
        `Maestra Vibe chat with ${selectedChatTitle}`,
        `Conversation ID: ${selectedConversationId}`,
        "",
      ];
      for (const message of history) {
        const sender = message.sender_id === userId ? "You" : people[message.sender_id]?.name || people[message.sender_id]?.username || "Other person";
        transcript.push(`[${new Date(message.created_at).toLocaleString()}] ${sender}: ${stickerOf(message.body) ? "Sticker" : message.body || (message.voice_url ? "Voice message" : message.video_url ? "Video" : message.image_url ? "Photo" : "")}`);
        const media = await getCachedMedia(message.id);
        if (media) {
          const extension = media.mimeType.includes("audio") ? "webm"
            : media.mimeType.includes("video") ? media.mimeType.includes("mp4") ? "mp4" : "webm"
              : "webp";
          attachments.push({
            name: `media/${new Date(message.created_at).getTime()}-${message.id}.${extension}`,
            data: new Uint8Array(await media.blob.arrayBuffer()),
          });
        }
      }
      const zip = createZip([
        { name: "chat-history.txt", data: new TextEncoder().encode(transcript.join("\n")) },
        ...attachments,
      ]);
      const downloadUrl = URL.createObjectURL(zip);
      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = `maestra-chat-${selectedConversationId}.zip`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "Could not export chat history.");
    } finally {
      setExporting(false);
    }
  };

  const insertEmoji = (emoji: string) => {
    const el = draftRef.current;
    const start = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? draft.length;
    sendRequestRef.current = null;
    setDraft((draft.slice(0, start) + emoji + draft.slice(end)).slice(0, 4000));
    requestAnimationFrame(() => el?.setSelectionRange(start + emoji.length, start + emoji.length));
  };

  const sendMessage = async (stickerBody?: string) => {
    if (!userId || !selectedConversationId || sendingRef.current || recording) return;
    const selectedImage = stickerBody ? null : imageFile;
    const selectedVideo = stickerBody ? null : videoFile;
    const selectedVoice = stickerBody ? null : voiceFile;
    const text = (stickerBody ?? draft).trim();
    if (!text && !selectedImage && !selectedVideo && !selectedVoice) return;
    if ([selectedImage, selectedVideo, selectedVoice].filter(Boolean).length > 1) {
      setError("Send one media attachment per message.");
      return;
    }
    if (blockedPeer || blockedByPeer) {
      setError(blockedPeer ? "You blocked this person. Unblock them to send a message." : "This person has blocked you.");
      return;
    }
    const conversationId = selectedConversationId;
    const body = text || (selectedVoice ? "Voice message" : selectedVideo ? "Video" : selectedImage ? "Photo" : "");
    const requestFingerprint = JSON.stringify({
      conversationId,
      body,
      image: selectedImage ? `${selectedImage.name}:${selectedImage.size}:${selectedImage.lastModified}` : null,
      video: selectedVideo ? `${selectedVideo.name}:${selectedVideo.size}:${selectedVideo.lastModified}` : null,
      voice: selectedVoice ? `${selectedVoice.type}:${selectedVoice.size}` : null,
      replyTo: replyingTo?.id ?? null,
    });
    if (sendRequestRef.current?.fingerprint !== requestFingerprint) {
      sendRequestRef.current = { fingerprint: requestFingerprint, id: crypto.randomUUID() };
    }
    const requestId = sendRequestRef.current.id;
    const pendingId = `pending:${requestId}`;
    const createdAt = new Date().toISOString();
    const optimistic: Message = {
      id: pendingId,
      conversation_id: conversationId,
      sender_id: userId,
      body,
      image_url: selectedImage ? imagePreview : null,
      voice_url: selectedVoice ? voicePreview : null,
      video_url: selectedVideo ? videoPreview : null,
      reply_to_message_id: replyingTo?.id ?? null,
      client_request_id: requestId,
      created_at: createdAt,
    };
    const priorSummary = summariesRef.current.find((summary) => summary.conversation_id === conversationId);
    setMessages((current) => [...current, optimistic]);
    setSummaries((current) => current.map((summary) => summary.conversation_id === conversationId ? {
      ...summary,
      last_message_at: createdAt,
      last_body: body,
      last_image_url: selectedImage ? imagePreview : null,
      last_sender_id: userId,
    } : summary).sort((left, right) => right.last_message_at.localeCompare(left.last_message_at)));
    sendingRef.current = true;
    setSending(true);
    setSendFailed(false);
    setError(null);
    try {
      setSendStage(selectedImage || selectedVideo || selectedVoice ? "Preparing attachment…" : "Sending message…");
      const compressedImage = selectedImage ? await compressImage(selectedImage, 150 * 1024) : null;
      const { data: existingMessage, error: existingError } = await supabase
        .from("messages")
        .select("id,conversation_id,sender_id,body,image_url,voice_url,video_url,reply_to_message_id,client_request_id,created_at")
        .eq("sender_id", userId)
        .eq("client_request_id", requestId)
        .maybeSingle();
      if (existingError) throw new Error(existingError.message);
      let sentMessage = existingMessage;
      if (!sentMessage) {
        if (selectedImage || selectedVideo || selectedVoice) setSendStage("Uploading media…");
        const [imageUrl, voiceUrl, videoUrl] = await Promise.all([
          compressedImage ? uploadChatImage(compressedImage) : Promise.resolve(null),
          selectedVoice ? uploadChatVoice(selectedVoice) : Promise.resolve(null),
          selectedVideo ? uploadChatVideo(selectedVideo) : Promise.resolve(null),
        ]);
        setSendStage("Saving message…");
        const { data: insertedMessage, error: sendError } = await supabase.from("messages").insert({
          conversation_id: conversationId,
          sender_id: userId,
          body,
          image_url: imageUrl,
          voice_url: voiceUrl,
          video_url: videoUrl,
          reply_to_message_id: replyingTo?.id ?? null,
          client_request_id: requestId,
        }).select("id,conversation_id,sender_id,body,image_url,voice_url,video_url,reply_to_message_id,client_request_id,created_at").single();
        sentMessage = insertedMessage;
        if (sendError) {
          if (sendError.code !== "23505") throw new Error(sendError.message);
          const { data: racedMessage, error: lookupError } = await supabase
            .from("messages")
            .select("id,conversation_id,sender_id,body,image_url,voice_url,video_url,reply_to_message_id,client_request_id,created_at")
            .eq("sender_id", userId)
            .eq("client_request_id", requestId)
            .maybeSingle();
          if (lookupError) throw new Error(lookupError.message);
          if (!racedMessage) throw new Error(sendError.message);
          sentMessage = racedMessage;
        }
      }
      if (!sentMessage) throw new Error("The message was not saved.");
      const savedMessage = sentMessage as Message;
      await saveCachedMessages([savedMessage]);
      if (compressedImage) await saveCachedMedia(savedMessage.id, compressedImage);
      if (selectedVoice) await saveCachedMedia(savedMessage.id, selectedVoice);
      if (selectedVideo) await saveCachedMedia(savedMessage.id, selectedVideo);
      const cachedBlob = compressedImage ?? selectedVoice ?? selectedVideo;
      if (cachedBlob) {
        const mediaUrl = URL.createObjectURL(cachedBlob);
        localMediaUrlsRef.current = { ...localMediaUrlsRef.current, [savedMessage.id]: mediaUrl };
        setLocalMediaUrls(localMediaUrlsRef.current);
        setLocalMediaTypes((current) => ({ ...current, [savedMessage.id]: cachedBlob.type }));
      }
      setMessages((current) => {
        if (current.some((message) => message.id === savedMessage.id)) {
          return current.filter((message) => message.id !== pendingId);
        }
        return current.map((message) => message.id === pendingId ? savedMessage : message);
      });
      setSummaries((current) => current.map((summary) => summary.conversation_id === conversationId ? {
        ...summary,
        last_message_at: savedMessage.created_at,
        last_body: savedMessage.body,
        last_image_url: savedMessage.image_url,
        last_sender_id: savedMessage.sender_id,
      } : summary).sort((left, right) => right.last_message_at.localeCompare(left.last_message_at)));
      sendRequestRef.current = null;
      if (!stickerBody) {
        setDraft("");
        setImageFile(null);
        setImagePreview(null);
        setVideoFile(null);
        setVideoPreview(null);
        setVoiceFile(null);
        setVoicePreview(null);
        setReplyingTo(null);
      }
      setPicker(null);
      setSendStage(null);
      void requestActivityPush({ type: "message", messageId: savedMessage.id }).then((pushError) => {
        if (pushError) setError("Message sent, but its push notification could not be delivered.");
      });
    } catch (sendFailure) {
      setMessages((current) => current.filter((message) => message.id !== pendingId));
      setSummaries((current) => current.map((summary) => summary.conversation_id === conversationId && summary.last_message_at === createdAt
        ? priorSummary ?? summary
        : summary));
      setSendFailed(true);
      setSendStage(null);
      setError(sendFailure instanceof Error ? sendFailure.message : "Could not send this message.");
    } finally {
      sendingRef.current = false;
      setSendStage(null);
      setSending(false);
    }
  };

  const copyMessage = async (message: Message) => {
    const text = message.body || (message.voice_url ? "Voice message" : message.video_url ? "Video" : message.image_url ? "Photo" : "");
    if (!text) {
      setError("This message has no text to copy.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch (copyError) {
      setError(copyError instanceof Error ? copyError.message : "Could not copy this message.");
    }
  };

  const reportMessage = async (message: Message) => {
    if (!userId || message.sender_id === userId) return;
    const reason = window.prompt("Report reason: harassment, spam, threats, or other", "other");
    if (!reason) return;
    if (!["harassment", "spam", "threats", "other"].includes(reason)) {
      setError("Choose harassment, spam, threats, or other as the report reason.");
      return;
    }
    const { error: reportError } = await supabase.from("chat_message_reports").insert({
      message_id: message.id,
      reporter_id: userId,
      reported_user_id: message.sender_id,
      reason,
    });
    if (reportError) setError(reportError.code === "23505" ? "You already reported this message." : reportError.message);
    else setError("Message report submitted.");
  };

  const forwardMessage = async (message: Message, target: InboxSummary) => {
    if (!userId || sendingRef.current) return;
    const fingerprint = `${message.id}:${target.conversation_id}`;
    if (forwardRequestRef.current?.fingerprint !== fingerprint) {
      forwardRequestRef.current = { fingerprint, id: crypto.randomUUID() };
    }
    const requestId = forwardRequestRef.current.id;
    sendingRef.current = true;
    setSending(true);
    setError(null);
    setSendFailed(false);
    try {
      const { data: alreadyForwarded, error: existingError } = await supabase
        .from("messages")
        .select("id")
        .eq("sender_id", userId)
        .eq("client_request_id", requestId)
        .maybeSingle();
      if (existingError) throw new Error(existingError.message);
      if (alreadyForwarded) {
        forwardRequestRef.current = null;
        setForwardingMessage(null);
        await loadSummaries();
        return;
      }
      let cachedMedia = await getCachedMedia(message.id);
      const mediaUrlForForward = message.voice_url ?? message.video_url ?? message.image_url;
      if (!cachedMedia && mediaUrlForForward) {
        const remoteIsChatMedia = mediaUrlForForward.includes("/chat-media/");
        const response = await fetch(remoteIsChatMedia ? `/api/chat/media/${message.id}` : mediaUrlForForward);
        if (!response.ok) throw new Error("The attachment could not be downloaded for forwarding.");
        const blob = await response.blob();
        await saveCachedMedia(message.id, blob);
        cachedMedia = { messageId: message.id, blob, mimeType: blob.type };
      }
      const mediaType = cachedMedia?.mimeType || cachedMedia?.blob.type || localMediaTypes[message.id] || "";
      let imageUrl: string | null = null;
      let voiceUrl: string | null = null;
      let videoUrl: string | null = null;
      if (cachedMedia) {
        if (mediaType.startsWith("image/")) imageUrl = await uploadChatImage(cachedMedia.blob);
        else if (mediaType.startsWith("audio/")) voiceUrl = await uploadChatVoice(cachedMedia.blob);
        else if (mediaType.startsWith("video/")) videoUrl = await uploadChatVideo(cachedMedia.blob);
        else throw new Error("This cached attachment type cannot be forwarded.");
      }
      const author = message.sender_id === userId
        ? "you"
        : people[message.sender_id]?.name || people[message.sender_id]?.username || "a member";
      const mediaLabel = voiceUrl ? "Voice message" : videoUrl ? "Video" : imageUrl ? "Photo" : "";
      const body = `Forwarded from ${author}: ${message.body || mediaLabel}`.trim().slice(0, 4000);
      const { data: insertedForward, error: forwardError } = await supabase.from("messages").insert({
        conversation_id: target.conversation_id,
        sender_id: userId,
        body,
        image_url: imageUrl,
        voice_url: voiceUrl,
        video_url: videoUrl,
        client_request_id: requestId,
      }).select("id,conversation_id,sender_id,body,image_url,voice_url,video_url,reply_to_message_id,client_request_id,created_at").single();
      let forwarded = insertedForward;
      if (forwardError) {
        if (forwardError.code !== "23505") throw new Error(forwardError.message);
        const { data: existingForward, error: lookupError } = await supabase
          .from("messages")
          .select("id,conversation_id,sender_id,body,image_url,voice_url,video_url,reply_to_message_id,client_request_id,created_at")
          .eq("sender_id", userId)
          .eq("client_request_id", requestId)
          .maybeSingle();
        if (lookupError) throw new Error(lookupError.message);
        if (!existingForward) throw new Error(forwardError.message);
        forwarded = existingForward;
      }
      if (!forwarded) throw new Error("The forwarded message was not saved.");
      await saveCachedMessages([forwarded as Message]);
      if (cachedMedia) {
        await saveCachedMedia(forwarded.id, cachedMedia.blob);
        const url = URL.createObjectURL(cachedMedia.blob);
        localMediaUrlsRef.current = { ...localMediaUrlsRef.current, [forwarded.id]: url };
        setLocalMediaUrls(localMediaUrlsRef.current);
        setLocalMediaTypes((current) => ({ ...current, [forwarded.id]: mediaType }));
      }
      forwardRequestRef.current = null;
      setForwardingMessage(null);
      setSendFailed(false);
      void requestActivityPush({ type: "message", messageId: forwarded.id });
      await loadSummaries();
    } catch (forwardError) {
      setSendFailed(true);
      setError(forwardError instanceof Error ? forwardError.message : "Could not forward this message.");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const closeMediaViewer = useCallback(() => setMediaViewer(null), []);
  const closeGroupDialog = useCallback(() => setGroupDialogOpen(false), []);
  const closeForwardDialog = useCallback(() => setForwardingMessage(null), []);
  const closeGroupManagement = useCallback(() => setGroupManagementOpen(false), []);
  const closeChat = useCallback(() => setSelectedConversationId(null), []);
  useOverlayHistory(closeChat, Boolean(selectedConversationId));
  useOverlayHistory(closeGroupDialog, groupDialogOpen);
  useOverlayHistory(closeForwardDialog, Boolean(forwardingMessage));
  useOverlayHistory(closeGroupManagement, groupManagementOpen);
  const { peerTyping } = useTypingIndicator({ supabase, conversationId: selectedConversationId, userId, draft });
  const unreadTotal = summaries.reduce((total, summary) => total + Number(summary.unread_count), 0);

  return (
    <>
    <main className="mx-auto flex h-[calc(100dvh-7.5rem)] max-w-7xl overflow-hidden border-x border-white/10 bg-[#07061a] text-zinc-100 md:h-dvh">
      <aside className={`flex w-full shrink-0 flex-col border-r border-white/10 bg-[#0e0b20] sm:w-[340px] lg:w-[390px] ${selectedConversationId ? "hidden sm:flex" : "flex"}`}>
        <header className="border-b border-white/10 px-4 pb-4 pt-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-violet-300">Messages</p>
              <h1 className="mt-1 text-2xl font-bold text-white">Inbox{unreadTotal ? <span className="ml-2 text-sm font-semibold text-violet-300">{unreadTotal}</span> : null}</h1>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => { setGroupDialogOpen(true); setError(null); }} aria-label="Create group conversation" title="Create group" className="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 text-zinc-200 hover:bg-white/10"><UserPlus className="h-5 w-5" /></button>
              <button type="button" onClick={() => { setInboxTab("Messages"); searchInputRef.current?.focus(); }} aria-label="Compose message" className="flex h-11 w-11 items-center justify-center rounded-full bg-linear-to-r from-[#7c3aed] to-[#2563eb] text-white"><SquarePen className="h-5 w-5" /></button>
            </div>
          </div>
          <div className="mb-4 flex rounded-full bg-[#110f2e] p-1" role="tablist" aria-label="Inbox sections">
            {(["Messages", "Status"] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={inboxTab === item} onClick={() => setInboxTab(item)} className={`h-10 flex-1 rounded-full text-sm font-semibold ${inboxTab === item ? "bg-linear-to-r from-[#7c3aed] to-[#2563eb] text-white" : "text-[#a8a2c9]"}`}>{item}</button>)}
          </div>
          {realtimeDisconnected ? <p role="status" className="mb-3 rounded-lg bg-violet-500/10 px-3 py-2 text-xs text-violet-200">Reconnecting to inbox updates…</p> : null}
          {inboxTab === "Messages" ? <input ref={searchInputRef} value={search} onChange={(event) => updateSearch(event.target.value)} placeholder="Find someone by username" aria-label="Find someone by username" className={fieldClass} /> : null}
          {inboxTab === "Messages" && search.trim() ? (
            <div className="mt-2 max-h-52 overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950">
              {searching ? <p className="p-3 text-sm text-zinc-500">Searching...</p> : searchResults.length ? searchResults.map((person) => (
                <button key={person.id} onClick={() => void startConversation(person)} className="flex w-full items-center gap-3 p-3 text-left hover:bg-white/5">
                  <Avatar person={person} />
                  <span className="min-w-0"><span className="block truncate text-sm font-semibold">{person.name || person.username}</span><span className="block truncate text-xs text-zinc-500">@{person.username}</span></span>
                </button>
              )) : <p className="p-3 text-sm text-zinc-500">No accounts found.</p>}
            </div>
          ) : null}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {!userId && !inboxLoading ? <Link href="/login" className="m-4 block rounded-2xl border border-white/10 bg-zinc-900 p-4 text-center text-sm text-zinc-300">Log in to open your inbox</Link> : null}
          {error && !selectedConversationId ? <p role="alert" className="mx-4 mt-4 rounded-xl border border-pink-400/20 bg-pink-400/10 p-3 text-sm text-pink-100">{error}</p> : null}

          {inboxTab === "Status" ? (
            <section className="p-4">
              <Suspense fallback={<div className="h-24 animate-pulse rounded-xl bg-white/[0.03]" />}>
                <StatusBar userId={userId} />
              </Suspense>
            </section>
          ) : (
          <>
          {userId ? (
            <section className="border-b border-white/[0.06] px-4 py-3">
              <Suspense fallback={<div className="h-24 animate-pulse rounded-xl bg-white/[0.03]" />}>
                <StatusBar userId={userId} />
              </Suspense>
            </section>
          ) : null}

          <section>
            <h2 className="px-4 pb-2 pt-4 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400">Messages{unreadTotal ? <span className="ml-2 text-violet-300">{unreadTotal} unread</span> : null}</h2>
            {inboxLoading ? <p className="px-4 py-6 text-center text-sm text-zinc-500">Loading conversations...</p> : null}
            {userId && !inboxLoading && !summaries.length ? <p className="px-4 py-5 text-sm text-zinc-500">No conversations yet. Message a friend or someone suggested below.</p> : null}
            {summaries.map((summary) => {
              const isGroup = summary.conversation_type === "group";
              const personId = summary.participant_one === userId ? summary.participant_two : summary.participant_one;
              const person = personId ? people[personId] : undefined;
              const preview = summary.last_image_url ? "📷 Photo"
                : summary.last_video_url ? "🎥 Video"
                  : stickerOf(summary.last_body ?? "") ? "Sticker"
                    : summary.last_body || "Start a conversation";
              const conversationTitle = isGroup ? summary.group_name || "Group conversation" : person?.name || person?.username || "Maestra member";
              return (
                <button key={summary.conversation_id} onClick={() => openConversation(summary.conversation_id, personId ?? undefined)} className={`flex w-full items-center gap-3 border-b border-white/[0.06] px-4 py-3.5 text-left transition hover:bg-white/[0.04] ${selectedConversationId === summary.conversation_id ? "bg-violet-400/[0.08]" : ""}`}>
                  {isGroup ? summary.group_photo_url
                    ? <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-violet-500/20">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={summary.group_photo_url} alt="" className="h-full w-full object-cover" />
                    </span>
                    : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-violet-500/20 text-violet-200"><Users className="h-5 w-5" /></span>
                    : <Avatar person={person} />}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2"><span className="truncate text-sm font-semibold text-white">{conversationTitle}</span><time className="shrink-0 text-[10px] text-zinc-500">{formatMessageTime(summary.last_message_at)}</time></span>
                    {isGroup ? <span className="mt-0.5 block text-[10px] text-violet-200/70">{summary.member_count ?? 0} members</span> : null}
                    <span className="mt-1 flex items-center justify-between gap-2"><span className={`truncate text-xs ${summary.unread_count ? "font-semibold text-zinc-200" : "text-zinc-500"}`}>{summary.last_sender_id === userId && summary.last_body ? "You: " : ""}{preview}</span>{summary.unread_count ? <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-violet-500 px-1 text-[10px] font-bold text-white">{summary.unread_count}</span> : null}</span>
                  </span>
                </button>
              );
            })}
          </section>

          {userId ? (
            <section className="border-t border-white/[0.06] px-4 py-4">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400">Suggested</h2>
              {communityLoading ? <p className="text-xs text-zinc-500">Finding people...</p> : suggestions.filter((person) => !summaries.some((summary) => summary.conversation_type !== "group" && (summary.participant_one === person.id || summary.participant_two === person.id))).length ? (
                <div className="space-y-3">
                  {suggestions.filter((person) => !summaries.some((summary) => summary.conversation_type !== "group" && (summary.participant_one === person.id || summary.participant_two === person.id))).map((person) => (
                    <article key={person.id} className="flex items-center gap-3">
                      <Avatar person={person} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-white">{person.name || person.username}</p>
                        <p className="truncate text-xs text-zinc-500">@{person.username}</p>
                      </div>
                      <button disabled={followingBusyId === person.id} onClick={() => void followPerson(person)} className="rounded-full border border-white/10 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-violet-400 disabled:opacity-50">
                        {followingBusyId === person.id ? "..." : "Follow"}
                      </button>
                      <button onClick={() => void startConversation(person)} className="rounded-full bg-violet-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-400">Message</button>
                    </article>
                  ))}
                </div>
              ) : <p className="text-xs text-zinc-500">No new people to suggest right now.</p>}
            </section>
          ) : null}
          </>
          )}
        </div>
      </aside>

      <section className={`min-w-0 flex-1 flex-col bg-[#09061a] ${selectedConversationId ? "flex" : "hidden sm:flex"}`}>
        {selectedConversationId && (selectedIsGroup || otherPerson) ? (
          <>
            <header className="flex h-[72px] shrink-0 items-center gap-3 border-b border-white/10 px-4">
              <button onClick={() => setSelectedConversationId(null)} aria-label="Back to inbox" className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10"><ArrowLeft className="h-5 w-5" /></button>
              {selectedIsGroup ? (
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {selectedSummary?.group_photo_url ? (
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-violet-500/20">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={selectedSummary.group_photo_url} alt="" className="h-full w-full object-cover" />
                    </span>
                  ) : <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-violet-500/20 text-violet-200"><Users className="h-5 w-5" /></span>}
                  <span className="min-w-0"><span className="block truncate text-sm font-semibold text-white">{selectedChatTitle}</span><span className="block truncate text-xs text-zinc-500">{selectedSummary?.member_count ?? selectedGroupMembers.length + 1} members</span></span>
                </div>
              ) : (
                <Link href={`/${otherPerson!.username}`} className="flex min-w-0 flex-1 items-center gap-3">
                  <Avatar person={otherPerson!} />
                  <span className="min-w-0"><span className="block truncate text-sm font-semibold text-white">{otherPerson!.name || otherPerson!.username}</span><span className="block truncate text-xs text-zinc-500">@{otherPerson!.username}</span></span>
                </Link>
              )}
              {selectedIsGroup ? (
                <button type="button" onClick={() => setGroupManagementOpen(true)} aria-label="Manage group members" title="Group members" className="flex h-11 w-11 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10"><Users className="h-5 w-5" /></button>
              ) : null}
              <button
                type="button"
                disabled
                aria-label="Voice and video calls coming soon"
                title="Calls coming soon: authenticated signalling and TURN are not configured."
                className="flex h-11 items-center justify-center gap-1 rounded-full px-2 text-zinc-500 disabled:cursor-not-allowed"
              >
                <Phone className="h-4 w-4" /><span className="text-[10px]">Soon</span>
              </button>
              {!selectedIsGroup ? (
                <button
                  type="button"
                  onClick={() => void toggleBlockedPeer()}
                  aria-label={blockedPeer ? "Unblock this user" : "Block this user"}
                  title={blockedPeer ? "Unblock user" : "Block user"}
                  className="flex h-11 w-11 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10"
                >
                  <Ban className="h-5 w-5" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void exportConversation()}
                disabled={exporting}
                aria-label="Download chat history"
                title="Download chat history"
                className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10 disabled:opacity-50"
              >
                <Download className="h-5 w-5" />
              </button>
            </header>

            {error ? <p role="alert" className="mx-4 mt-3 rounded-xl border border-pink-400/20 bg-pink-400/10 p-3 text-sm text-pink-100">{error}</p> : null}
            {selectedIsGroup && selectedGroupMembers.length ? (
              <div className="flex shrink-0 gap-2 overflow-x-auto border-b border-white/[0.06] px-4 py-2">
                {selectedGroupMembers.map((member) => (
                  <span key={member.id} className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/[0.04] px-2 py-1 text-[10px] text-zinc-300">
                    <Avatar person={member} />
                    {member.name || `@${member.username}`}
                  </span>
                ))}
              </div>
            ) : null}
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-5">
              {messages.map((message, index) => {
                const own = message.sender_id === userId;
                const localSrc = localMediaUrls[message.id];
                const mimeType = localMediaTypes[message.id] ?? "";
                const remoteType = message.voice_url ? "audio"
                  : message.video_url ? "video"
                    : message.image_url ? "image"
                      : null;
                const mediaType = mimeType.startsWith("audio/") ? "audio"
                  : mimeType.startsWith("video/") ? "video"
                    : mimeType.startsWith("image/") ? "image"
                      : remoteType;
                const mediaSrc = localSrc ?? message.voice_url ?? message.video_url ?? message.image_url;
                const imageSrc = mediaType === "image" ? mediaSrc : null;
                const videoSrc = mediaType === "video" ? mediaSrc : null;
                const voiceSrc = mediaType === "audio" ? mediaSrc : null;
                const sticker = stickerOf(message.body);
                const priorMessage = messages[index - 1];
                const showDate = !priorMessage
                  || new Date(priorMessage.created_at).toDateString() !== new Date(message.created_at).toDateString();
                const replyTarget = message.reply_to_message_id
                  ? messages.find((candidate) => candidate.id === message.reply_to_message_id)
                  : null;
                const replyAuthor = replyTarget?.sender_id === userId
                  ? "You"
                  : replyTarget ? people[replyTarget.sender_id]?.name || people[replyTarget.sender_id]?.username || "Member" : "Earlier message";
                const replyText = replyTarget?.body
                  || (replyTarget?.voice_url ? "Voice message" : replyTarget?.video_url ? "Video" : replyTarget?.image_url ? "Photo" : "Earlier message");
                const messageAuthor = own ? "you" : people[message.sender_id]?.name || people[message.sender_id]?.username || "member";
                return (
                  <div key={message.id}>
                    {showDate ? <p className="mb-4 mt-2 text-center text-[11px] text-zinc-500">{new Date(message.created_at).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", year: "numeric" })}</p> : null}
                    <div className={`mb-3 flex ${own ? "justify-end" : "justify-start"}`}>
                      <div className={`max-w-[82%] rounded-3xl px-4 py-2.5 ${own ? "rounded-br-lg bg-violet-600 text-white" : "rounded-bl-lg border border-white/10 bg-zinc-900 text-zinc-100"}`}>
                        {replyTarget || message.reply_to_message_id ? (
                          <div className="mb-2 rounded-xl border-l-2 border-white/40 bg-black/10 px-2 py-1 text-[11px]">
                            <span className="block font-semibold">{replyAuthor}</span>
                            <span className="block max-w-60 truncate text-white/75">{replyText}</span>
                          </div>
                        ) : null}
                        {imageSrc ? (
                          <button type="button" onClick={() => setMediaViewer({ src: imageSrc, type: "image", label: `Image shared by ${messageAuthor}` })} className="block">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={imageSrc} alt={`Image shared by ${messageAuthor}`} className="mb-2 max-h-72 max-w-full rounded-2xl object-cover" />
                          </button>
                        ) : null}
                        {videoSrc ? (
                          <div className="relative mb-2">
                            <video src={videoSrc} controls playsInline preload="metadata" className="max-h-72 max-w-full rounded-2xl" aria-label={`Video shared by ${messageAuthor}`} />
                            <button type="button" onClick={() => setMediaViewer({ src: videoSrc, type: "video", label: `Video shared by ${messageAuthor}` })} className="mt-1 min-h-11 rounded-full bg-black/30 px-3 text-xs text-white hover:bg-black/50">Open full-screen</button>
                          </div>
                        ) : null}
                        {sticker && !imageSrc && !videoSrc && !voiceSrc ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={sticker.src} alt={sticker.label} className="h-28 w-28" />
                        ) : null}
                        {voiceSrc ? <VoiceMessagePlayer key={voiceSrc} src={voiceSrc} /> : null}
                        {message.body && !sticker && !(voiceSrc && message.body === "Voice message") && !(videoSrc && message.body === "Video") && !(imageSrc && message.body === "Photo")
                          ? <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{message.body}</p>
                          : null}
                        <p className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${own ? "text-violet-100/70" : "text-zinc-500"}`}>
                          <time dateTime={message.created_at}>{formatMessageTime(message.created_at)}</time>
                          {own ? readMessageIds.has(message.id)
                            ? <CheckCheck aria-label="Read" className="h-3.5 w-3.5 text-sky-200" />
                            : <Check aria-label="Sent" className="h-3.5 w-3.5" />
                            : null}
                        </p>
                        <div className="mt-1 flex justify-end gap-1 border-t border-white/10 pt-1">
                          <button type="button" disabled={message.id.startsWith("pending:")} onClick={() => { sendRequestRef.current = null; setReplyingTo(message); }} aria-label="Reply to message" title="Reply" className="flex h-11 w-11 items-center justify-center rounded-full text-white/70 hover:bg-white/10 disabled:opacity-40"><CornerUpLeft className="h-3.5 w-3.5" /></button>
                          <button type="button" disabled={message.id.startsWith("pending:")} onClick={() => void copyMessage(message)} aria-label="Copy message text" title="Copy" className="flex h-11 w-11 items-center justify-center rounded-full text-white/70 hover:bg-white/10 disabled:opacity-40"><Copy className="h-3.5 w-3.5" /></button>
                          <button type="button" disabled={message.id.startsWith("pending:")} onClick={() => setForwardingMessage(message)} aria-label="Forward message" title="Forward" className="flex h-11 w-11 items-center justify-center rounded-full text-white/70 hover:bg-white/10 disabled:opacity-40"><Forward className="h-3.5 w-3.5" /></button>
                          {!own ? <button type="button" disabled={message.id.startsWith("pending:")} onClick={() => void reportMessage(message)} aria-label="Report message" title="Report" className="flex h-11 w-11 items-center justify-center rounded-full text-white/70 hover:bg-white/10 disabled:opacity-40"><Flag className="h-3.5 w-3.5" /></button> : null}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
              {!messages.length ? <p className="m-auto max-w-xs text-center text-sm leading-relaxed text-zinc-500">Say hello to {selectedChatTitle} and start your conversation.</p> : null}
              {peerTyping ? (
  <div className="flex justify-start" role="status" aria-label="Typing">
    <span className="inline-flex items-center gap-1 rounded-2xl bg-white/10 px-3 py-2.5">
      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-300 motion-reduce:animate-none" />
      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-300 [animation-delay:150ms] motion-reduce:animate-none" />
      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-300 [animation-delay:300ms] motion-reduce:animate-none" />
    </span>
  </div>
) : null}
<div ref={messagesEndRef} />
            </div>

            <div className="shrink-0 border-t border-white/10 bg-[#0d0a20] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {sendStage ? <p role="status" aria-live="polite" className="mb-2 text-xs text-violet-200">{sendStage}</p> : null}
              {blockedByPeer ? <p role="status" className="mb-3 rounded-xl bg-zinc-800 px-3 py-2 text-xs text-zinc-300">You cannot send messages in this conversation because this person blocked you.</p> : null}
              {blockedPeer ? <p role="status" className="mb-3 rounded-xl bg-zinc-800 px-3 py-2 text-xs text-zinc-300">You blocked this person. Use the block control above to unblock them.</p> : null}
              {replyingTo ? (
                <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-violet-400/20 bg-violet-500/10 px-3 py-2">
                  <span className="min-w-0 text-xs text-violet-100"><span className="block font-semibold">Replying to {replyingTo.sender_id === userId ? "your message" : people[replyingTo.sender_id]?.name || "member"}</span><span className="block truncate text-white/65">{replyingTo.body || "Media message"}</span></span>
                  <button type="button" onClick={() => { sendRequestRef.current = null; setReplyingTo(null); }} aria-label="Cancel reply" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/10"><X className="h-4 w-4" /></button>
                </div>
              ) : null}
              {imagePreview ? (
                <div className="relative mb-3 inline-block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={imagePreview} alt="Image to send" className="h-20 w-20 rounded-xl object-cover" />
                  <button disabled={sending} onClick={() => { sendRequestRef.current = null; setImageFile(null); setImagePreview(null); }} aria-label="Remove attached image" className="absolute -right-2 -top-2 flex h-11 w-11 items-center justify-center rounded-full bg-zinc-800 text-white disabled:opacity-40"><X className="h-4 w-4" /></button>
                </div>
              ) : null}
              {videoPreview ? (
                <div className="relative mb-3 inline-block">
                  <video src={videoPreview} controls playsInline className="h-24 max-w-48 rounded-xl object-cover" aria-label="Video to send" />
                  <button disabled={sending} onClick={() => { sendRequestRef.current = null; setVideoFile(null); setVideoPreview(null); }} aria-label="Remove attached video" className="absolute -right-2 -top-2 flex h-11 w-11 items-center justify-center rounded-full bg-zinc-800 text-white disabled:opacity-40"><X className="h-4 w-4" /></button>
                </div>
              ) : null}
              {voicePreview ? (
                <div className="mb-3 flex items-center gap-3 rounded-xl border border-violet-400/20 bg-violet-500/10 p-2">
                  <VoiceMessagePlayer key={voicePreview} src={voicePreview} />
                  <button type="button" disabled={sending} onClick={() => { sendRequestRef.current = null; setVoiceFile(null); setVoicePreview(null); }} aria-label="Remove voice message" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/10 disabled:opacity-40"><X className="h-4 w-4" /></button>
                </div>
              ) : null}
              {picker ? (
                <div className="mb-3 rounded-2xl border border-white/10 bg-[#17132f] p-3">
                  <div className="mb-2 flex gap-2">
                    <button type="button" onClick={() => setPicker("emoji")} className={`rounded-full px-3 py-1 text-xs ${picker === "emoji" ? "bg-violet-500 text-white" : "text-zinc-400"}`}>Emoji</button>
                    <button type="button" onClick={() => setPicker("sticker")} className={`rounded-full px-3 py-1 text-xs ${picker === "sticker" ? "bg-violet-500 text-white" : "text-zinc-400"}`}>Stickers</button>
                  </div>
                  {picker === "emoji" ? (
                    <EmojiPicker
                      onEmojiClick={(data: EmojiClickData) => insertEmoji(data.emoji)}
                      theme={"dark" as unknown as Theme}
                      emojiStyle={"native" as unknown as EmojiStyle}
                      width="100%"
                      height={340}
                      lazyLoadEmojis
                      autoFocusSearch={false}
                      previewConfig={{ showPreview: false }}
                      searchPlaceholder="Search emoji"
                    />
                  ) : (
                    <div className="grid max-h-[340px] grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-6">
                      {STICKERS.map((sticker) => (
                        <button key={sticker.id} type="button" disabled={sending} aria-label={sticker.label} onClick={() => void sendMessage(stickerToken(sticker.id))} className="rounded-xl bg-white/[0.05] p-2 hover:bg-violet-500/20 disabled:opacity-40">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={sticker.src} alt="" className="mx-auto h-16 w-16" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
              <div className="flex items-end gap-2">
                <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/10 text-zinc-300 hover:bg-white/5" aria-label="Attach photo or video">
                  <ImagePlus className="h-5 w-5" />
                  <input type="file" accept="image/*,video/mp4,video/webm" className="sr-only" disabled={sending || recording || Boolean(voiceFile) || blockedPeer || blockedByPeer} onChange={(event) => { chooseImage(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
                </label>
                <button type="button" disabled={sending} onClick={() => setPicker((current) => current ? null : "emoji")} aria-label="Emoji and stickers" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 text-zinc-300 hover:bg-white/5 disabled:opacity-40"><Smile className="h-5 w-5" /></button>
                <button
                  type="button"
                  aria-label={recording ? "Release to finish recording" : "Hold to record a voice message"}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    recordingHeldRef.current = true;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    void startRecording();
                  }}
                  onPointerUp={stopRecording}
                  onPointerCancel={stopRecording}
                  onKeyDown={(event) => {
                    if (event.key === " " && !event.repeat) {
                      event.preventDefault();
                      recordingHeldRef.current = true;
                      void startRecording();
                    }
                  }}
                  onKeyUp={(event) => {
                    if (event.key === " ") stopRecording();
                  }}
                  onContextMenu={(event) => event.preventDefault()}
                  disabled={sending || Boolean(voiceFile) || Boolean(imageFile) || Boolean(videoFile) || blockedPeer || blockedByPeer}
                  className={`flex h-11 w-11 shrink-0 touch-none items-center justify-center rounded-full border ${recording ? "border-pink-300 bg-pink-500 text-white" : "border-white/10 text-zinc-300 hover:bg-white/5"} disabled:opacity-40`}
                ><Mic className="h-5 w-5" /></button>
                <textarea ref={draftRef} value={draft} onChange={(event) => { sendRequestRef.current = null; setSendFailed(false); setDraft(event.target.value); }} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendMessage(); } }} rows={1} maxLength={4000} disabled={sending || blockedPeer || blockedByPeer} placeholder={blockedByPeer ? "Messaging is unavailable" : "Message..."} className="max-h-32 min-h-11 min-w-0 flex-1 resize-y rounded-3xl border border-white/10 bg-zinc-900 px-4 py-3 text-sm text-white outline-none placeholder:text-zinc-500 focus:border-violet-400 disabled:opacity-50" />
                <button onClick={() => void sendMessage()} disabled={sending || recording || blockedPeer || blockedByPeer || (!draft.trim() && !imageFile && !videoFile && !voiceFile)} aria-label={sendFailed ? "Retry sending message" : "Send message"} title={sendFailed ? "Retry sending" : "Send message"} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-violet-500 text-white transition hover:bg-violet-400 disabled:opacity-40">
                  <Send className="h-4 w-4" />
                </button>
              </div>
              {recording ? (
                <div role="status" className="mt-2 flex items-center gap-3 pl-14">
                  <span className="text-xs tabular-nums text-pink-200">{Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, "0")} / 2:00</span>
                  <span className="flex h-6 flex-1 items-center gap-0.5" aria-label="Recording waveform">
                    {waveform.map((height, index) => <span key={index} className="w-1 rounded-full bg-fuchsia-300" style={{ height: `${height}%` }} />)}
                  </span>
                  <button type="button" onClick={cancelRecording} className="min-h-11 rounded-full px-3 text-xs font-semibold text-pink-200 hover:bg-pink-500/10">Cancel</button>
                  <span className="text-[10px] text-zinc-500">Release to send</span>
                </div>
              ) : (
                <p className="mt-2 pl-14 text-[10px] text-zinc-600"><Sticker className="mr-1 inline h-3 w-3" />Hold mic to record · Enter to send · Shift + Enter for a new line</p>
              )}
            </div>
          </>
        ) : (
          <div className="hidden h-full flex-col items-center justify-center text-center sm:flex">
            <div className="flex h-20 w-20 items-center justify-center rounded-full border border-violet-300/20 bg-violet-400/10"><MessageCircle className="h-9 w-9 text-violet-300" /></div>
            <h2 className="mt-5 text-xl font-semibold text-white">Your messages</h2>
            <p className="mt-2 max-w-sm text-sm leading-relaxed text-zinc-500">Choose a conversation or find someone to chat with.</p>
          </div>
        )}
      </section>
    </main>
    {groupDialogOpen ? (
      <div className="fixed inset-0 z-[250] flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) closeGroupDialog(); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="create-group-title" className="max-h-[90dvh] w-full overflow-y-auto rounded-t-3xl border border-white/10 bg-[#141028] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-white shadow-2xl sm:max-w-lg sm:rounded-3xl">
          <header className="mb-4 flex items-center justify-between">
            <h2 id="create-group-title" className="text-lg font-semibold">Create a group</h2>
            <button type="button" onClick={closeGroupDialog} aria-label="Close group creation" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10"><X className="h-5 w-5" /></button>
          </header>
          <label className="mb-3 block text-sm font-medium" htmlFor="group-name">Group name</label>
          <input id="group-name" maxLength={80} value={groupName} onChange={(event) => setGroupName(event.target.value)} placeholder="Name this group" className={fieldClass} />
          <div className="my-4 flex items-center gap-3">
            {groupPhotoPreview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={groupPhotoPreview} alt="Group photo preview" className="h-14 w-14 rounded-full object-cover" />
            ) : <span className="flex h-14 w-14 items-center justify-center rounded-full bg-violet-500/20 text-violet-200"><Users className="h-6 w-6" /></span>}
            <label className="cursor-pointer rounded-full border border-white/15 px-4 py-2 text-sm text-zinc-200 hover:bg-white/10">
              Optional group photo
              <input type="file" accept="image/*" className="sr-only" onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (!file) return;
                if (!file.type.startsWith("image/")) {
                  setError("Choose an image for the group photo.");
                  return;
                }
                setGroupPhotoFile(file);
                setGroupPhotoPreview(URL.createObjectURL(file));
              }} />
            </label>
            {groupPhotoPreview ? <button type="button" onClick={() => { setGroupPhotoFile(null); setGroupPhotoPreview(null); }} className="min-h-11 px-2 text-xs text-zinc-400 hover:text-white">Remove</button> : null}
          </div>
          <label htmlFor="group-people-search" className="mb-2 block text-sm font-semibold">Find and choose people ({groupMemberIds.length} selected)</label>
          <input id="group-people-search" value={search} onChange={(event) => updateSearch(event.target.value)} placeholder="Search username" className={fieldClass + " mb-3"} />
          <div className="max-h-64 overflow-y-auto rounded-2xl border border-white/10">
            {groupCandidates.length ? groupCandidates.map((person) => {
              const checked = groupMemberIds.includes(person.id);
              return (
                <label key={person.id} className="flex min-h-14 cursor-pointer items-center gap-3 border-b border-white/[0.06] px-3 last:border-0 hover:bg-white/[0.04]">
                  <input type="checkbox" checked={checked} onChange={() => toggleGroupMember(person.id)} className="h-5 w-5 accent-violet-500" />
                  <Avatar person={person} />
                  <span className="min-w-0"><span className="block truncate text-sm font-medium">{person.name || person.username}</span><span className="block truncate text-xs text-zinc-500">@{person.username}</span></span>
                </label>
              );
            }) : <p className="p-4 text-sm text-zinc-500">Find people in the inbox search first, or follow someone to see them here.</p>}
          </div>
          <p className="mt-3 text-xs text-zinc-500">Review: {groupName.trim() || "New group"} · {groupMemberIds.length + 1} members including you.</p>
          <footer className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={closeGroupDialog} className="min-h-11 rounded-full px-4 text-sm text-zinc-300 hover:bg-white/10">Cancel</button>
            <button type="button" onClick={() => void createGroupConversation()} disabled={groupCreating || !groupName.trim() || groupMemberIds.length < 2} className="min-h-11 rounded-full bg-violet-500 px-5 text-sm font-semibold text-white hover:bg-violet-400 disabled:opacity-40">{groupCreating ? "Creating…" : "Create group"}</button>
          </footer>
        </section>
      </div>
    ) : null}
    {groupManagementOpen && selectedIsGroup ? (
      <div className="fixed inset-0 z-[250] flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) closeGroupManagement(); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="group-members-title" className="max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border border-white/10 bg-[#141028] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-white shadow-2xl sm:max-w-lg sm:rounded-3xl">
          <header className="mb-4 flex items-center justify-between">
            <div><h2 id="group-members-title" className="text-lg font-semibold">{selectedChatTitle}</h2><p className="text-xs text-zinc-500">Your role: {selectedGroupRole || "member"}</p></div>
            <button type="button" onClick={closeGroupManagement} aria-label="Close group members" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10"><X className="h-5 w-5" /></button>
          </header>
          <div className="space-y-2">
            {selectedGroupMembers.map((member) => (
              <div key={member.id} className="flex min-h-14 items-center gap-3 rounded-xl bg-white/[0.04] px-3 py-2">
                <Avatar person={member} />
                <span className="min-w-0 flex-1 truncate text-sm">{member.name || `@${member.username}`}</span>
                <span className="text-xs text-zinc-500">{member.role}</span>
                {selectedGroupRole === "owner" && member.role !== "owner" ? (
                  <select value={member.role} aria-label={`Role for ${member.name || member.username}`} onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (value === "admin" || value === "member") void changeGroupMemberRole(member.id, value);
                  }} className="min-h-11 rounded-lg border border-white/10 bg-zinc-900 px-2 text-xs text-white">
                    <option value="member">Member</option>
                    <option value="admin">Admin</option>
                  </select>
                ) : null}
                {(selectedGroupRole === "owner" || selectedGroupRole === "admin") && member.role !== "owner" ? (
                  <button type="button" onClick={() => void removeGroupMember(member.id)} aria-label={`Remove ${member.name || member.username}`} className="flex h-11 w-11 items-center justify-center rounded-full text-zinc-300 hover:bg-pink-500/10 hover:text-pink-200"><X className="h-4 w-4" /></button>
                ) : null}
              </div>
            ))}
          </div>
          {selectedGroupRole === "admin" || selectedGroupRole === "member" ? (
            <button type="button" onClick={() => void removeGroupMember(userId ?? "")} className="mt-4 min-h-11 rounded-full border border-pink-300/20 px-4 text-sm text-pink-200 hover:bg-pink-500/10">Leave group</button>
          ) : <p className="mt-4 text-xs text-zinc-500">Owner role changes and member removals are enforced by the database.</p>}
        </section>
      </div>
    ) : null}
    {forwardingMessage ? (
      <div className="fixed inset-0 z-[250] flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) closeForwardDialog(); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="forward-message-title" className="max-h-[80dvh] w-full overflow-y-auto rounded-t-3xl border border-white/10 bg-[#141028] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-white shadow-2xl sm:max-w-lg sm:rounded-3xl">
          <header className="mb-4 flex items-center justify-between">
            <h2 id="forward-message-title" className="text-lg font-semibold">Forward message</h2>
            <button type="button" onClick={closeForwardDialog} aria-label="Close forward dialog" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10"><X className="h-5 w-5" /></button>
          </header>
          <p className="mb-3 line-clamp-2 text-sm text-zinc-400">{forwardingMessage.body || "Media message"}</p>
          <div className="space-y-1">
            {summaries.filter((summary) => summary.conversation_id !== selectedConversationId).map((summary) => {
              const isGroup = summary.conversation_type === "group";
              const peerId = summary.participant_one === userId ? summary.participant_two : summary.participant_one;
              const title = isGroup ? summary.group_name || "Group conversation" : peerId ? people[peerId]?.name || people[peerId]?.username || "Maestra member" : "Conversation";
              return <button key={summary.conversation_id} type="button" disabled={sending} onClick={() => void forwardMessage(forwardingMessage, summary)} className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2 text-left hover:bg-white/[0.06] disabled:opacity-50">
                {isGroup ? <span className="flex h-10 w-10 items-center justify-center rounded-full bg-violet-500/20 text-violet-200"><Users className="h-4 w-4" /></span> : <Avatar person={peerId ? people[peerId] : undefined} />}
                <span className="min-w-0 flex-1 truncate text-sm">{title}</span>
                <Forward className="h-4 w-4 text-zinc-500" />
              </button>;
            })}
            {!summaries.some((summary) => summary.conversation_id !== selectedConversationId) ? <p className="py-4 text-sm text-zinc-500">No other conversations are available to forward to.</p> : null}
          </div>
        </section>
      </div>
    ) : null}
    {mediaViewer ? <ChatMediaViewer src={mediaViewer.src} type={mediaViewer.type} label={mediaViewer.label} onClose={closeMediaViewer} /> : null}
    </>
  );
}

function Avatar({ person }: { person?: Person }) {
  return (
    <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-violet-600 to-fuchsia-500 text-sm font-bold text-white">
      {person?.avatar_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={person.avatar_url} alt="" className="h-full w-full object-cover" />
      ) : person ? avatarLabel(person) : "MV"}
    </span>
  );
}
