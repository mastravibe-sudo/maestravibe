import "server-only";

import type { SocialAdapter } from "@/lib/social/adapters/types";
import { instagramAdapter } from "@/lib/social/adapters/instagram";
import { facebookAdapter } from "@/lib/social/adapters/facebook";
import { tiktokAdapter } from "@/lib/social/adapters/tiktok";
import { threadsAdapter } from "@/lib/social/adapters/threads";
import { googleAdapter } from "@/lib/social/adapters/google";

// Adapters keep provider-specific token checks behind one server-only interface.
const adapters: Record<string, SocialAdapter> = {
  instagram: instagramAdapter,
  facebook: facebookAdapter,
  tiktok: tiktokAdapter,
  threads: threadsAdapter,
  google: googleAdapter,
};

export function getSocialAdapter(provider: string): SocialAdapter | null {
  return Object.prototype.hasOwnProperty.call(adapters, provider)
    ? adapters[provider]
    : null;
}