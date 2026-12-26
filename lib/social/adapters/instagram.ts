import "server-only";

import { decryptSocialToken } from "@/lib/social/crypto";
import type { SocialAccountRow } from "@/lib/social/accounts";
import type { SocialAdapter, VerifyResult } from "@/lib/social/adapters/types";
import {
  isRecord,
  metaApiVersion,
  metaFailureResult,
  metaGet,
  type MetaResult,
} from "@/lib/social/adapters/meta";

// Re-runs the same discovery call used when the account was connected and
// checks that this Instagram account is still shared with the app.
export async function verifyInstagramAccount(
  account: SocialAccountRow
): Promise<VerifyResult> {
  try {
    const version = metaApiVersion();
    const accessToken = decryptSocialToken(account.access_token_encrypted);
    const path = `/${version}/me/assigned_instagram_accounts`;

    let next: URL | null = new URL(`https://graph.facebook.com${path}`);
    next.searchParams.set("fields", "id,username");
    next.searchParams.set("limit", "100");

    for (let page = 0; next && page < 10; page += 1) {
      const result: MetaResult = await metaGet(next, accessToken);

      if (!result.ok) {
        return metaFailureResult("Instagram", result.failure);
      }

      const list = Array.isArray(result.data.data) ? result.data.data : [];

      if (
        list.some(
          (item) => isRecord(item) && item.id === account.provider_account_id
        )
      ) {
        return { ok: true };
      }

      const rawNext = isRecord(result.data.paging)
        ? result.data.paging.next
        : null;

      if (typeof rawNext === "string") {
        const candidate = new URL(rawNext);

        if (
          candidate.protocol !== "https:" ||
          candidate.hostname !== "graph.facebook.com" ||
          candidate.pathname !== path
        ) {
          return {
            ok: false,
            status: "error",
            message: "Instagram verification returned an invalid page link.",
          };
        }

        candidate.searchParams.delete("access_token");
        next = candidate;
      } else {
        next = null;
      }
    }

    if (next) {
      return {
        ok: false,
        status: "error",
        message:
          "Instagram verification reached its pagination limit. Try again later.",
      };
    }

    return {
      ok: false,
      status: "revoked",
      message:
        "This Instagram account is no longer shared with Maestra Vibe. Reconnect and select it again.",
    };
  } catch (error) {
    return {
      ok: false,
      status: "error",
      message:
        error instanceof Error
          ? error.message.slice(0, 200)
          : "Instagram verification failed.",
    };
  }
}

export const instagramAdapter: SocialAdapter = {
  provider: "instagram",
  verify: verifyInstagramAccount,
};