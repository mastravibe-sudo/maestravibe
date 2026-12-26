import "server-only";

import { decryptSocialToken } from "@/lib/social/crypto";
import type { SocialAccountRow } from "@/lib/social/accounts";
import type { SocialAdapter, VerifyResult } from "@/lib/social/adapters/types";
import {
  metaApiVersion,
  metaFailureResult,
  metaGet,
} from "@/lib/social/adapters/meta";

// Reads the Page itself with its own Page access token.
export async function verifyFacebookPage(
  account: SocialAccountRow
): Promise<VerifyResult> {
  try {
    const version = metaApiVersion();
    const accessToken = decryptSocialToken(account.access_token_encrypted);

    const url = new URL(
      `https://graph.facebook.com/${version}/${encodeURIComponent(
        account.provider_account_id
      )}`
    );
    url.searchParams.set("fields", "id,name");

    const result = await metaGet(url, accessToken);

    if (!result.ok) {
      return metaFailureResult("Facebook", result.failure);
    }

    if (result.data.id !== account.provider_account_id) {
      return {
        ok: false,
        status: "error",
        message: "Facebook returned a different Page than the one connected.",
      };
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      status: "error",
      message:
        error instanceof Error
          ? error.message.slice(0, 200)
          : "Facebook verification failed.",
    };
  }
}

export const facebookAdapter: SocialAdapter = {
  provider: "facebook",
  verify: verifyFacebookPage,
};