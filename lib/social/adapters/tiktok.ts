import "server-only";

import { decryptSocialToken } from "@/lib/social/crypto";
import {
  saveAccountTokens,
  type SocialAccountRow,
} from "@/lib/social/accounts";
import {
  ReconnectRequiredError,
  type SocialAdapter,
  type VerifyResult,
} from "@/lib/social/adapters/types";

type JsonRecord = Record<string, unknown>;

const TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
const USER_INFO_URL = "https://open.tiktokapis.com/v2/user/info/";

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

function expiryDate(seconds: unknown, fallback: string | null = null) {
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
    ? new Date(Date.now() + seconds * 1000).toISOString()
    : fallback;
}

// Returns only a short error code, never a response body or any token.
function failureCode(payload: unknown, status: number): string | null {
  if (isRecord(payload)) {
    if (typeof payload.error === "string" && payload.error.length) {
      return payload.error.slice(0, 80);
    }
    if (
      isRecord(payload.error) &&
      typeof payload.error.code === "string" &&
      payload.error.code !== "ok"
    ) {
      return payload.error.code.slice(0, 80);
    }
  }

  return status >= 200 && status < 300 ? null : `http_${status}`;
}

// Returns a valid access token, refreshing and saving new tokens when needed.
export async function getTikTokAccessToken(
  account: SocialAccountRow
): Promise<string> {
  const expiry = account.token_expires_at
    ? Date.parse(account.token_expires_at)
    : 0;

  if (expiry > Date.now() + 10 * 60 * 1000) {
    return decryptSocialToken(account.access_token_encrypted);
  }

  if (!account.refresh_token_encrypted) {
    throw new ReconnectRequiredError(
      "TikTok authorization expired. Reconnect your account."
    );
  }

  const refreshExpiry = account.refresh_token_expires_at
    ? Date.parse(account.refresh_token_expires_at)
    : 0;

  if (refreshExpiry && refreshExpiry <= Date.now()) {
    throw new ReconnectRequiredError(
      "TikTok refresh authorization expired. Reconnect your account."
    );
  }

  const form = new URLSearchParams({
    client_key: requiredEnv("TIKTOK_CLIENT_KEY"),
    client_secret: requiredEnv("TIKTOK_CLIENT_SECRET"),
    grant_type: "refresh_token",
    refresh_token: decryptSocialToken(account.refresh_token_encrypted),
  });

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Cache-Control": "no-cache",
    },
    body: form.toString(),
    cache: "no-store",
    redirect: "error",
  });

  const payload: unknown = await response.json().catch(() => null);
  const code = failureCode(payload, response.status);

  if (!isRecord(payload) || code) {
    if (code === "invalid_grant") {
      throw new ReconnectRequiredError(
        "TikTok authorization was revoked or expired. Reconnect your account."
      );
    }
    throw new Error(`TikTok token refresh failed: ${code || "invalid_response"}`);
  }

  const accessToken = payload.access_token;
  const refreshToken = payload.refresh_token;

  if (
    typeof accessToken !== "string" ||
    !accessToken.length ||
    typeof refreshToken !== "string" ||
    !refreshToken.length
  ) {
    throw new Error("TikTok did not return valid refreshed tokens.");
  }

  if (
    typeof payload.open_id === "string" &&
    payload.open_id !== account.provider_account_id
  ) {
    throw new Error("TikTok refresh returned a different account.");
  }

  await saveAccountTokens(account, {
    accessToken,
    refreshToken,
    expiresAt: expiryDate(payload.expires_in),
    refreshExpiresAt: expiryDate(
      payload.refresh_expires_in,
      account.refresh_token_expires_at
    ),
    scopes:
      typeof payload.scope === "string"
        ? payload.scope
            .split(",")
            .map((scope) => scope.trim())
            .filter(Boolean)
        : undefined,
  });

  return accessToken;
}

export async function verifyTikTokAccount(
  account: SocialAccountRow
): Promise<VerifyResult> {
  try {
    const accessToken = await getTikTokAccessToken(account);

    const url = new URL(USER_INFO_URL);
    url.searchParams.set("fields", "open_id,display_name");

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
      redirect: "error",
    });

    const payload: unknown = await response.json().catch(() => null);

    if (response.status === 401) {
      return {
        ok: false,
        status: "expired",
        message: "TikTok rejected the saved authorization. Reconnect your account.",
      };
    }

    const code = failureCode(payload, response.status);

    if (!isRecord(payload) || code) {
      if (code === "access_token_invalid") {
        return {
          ok: false,
          status: "expired",
          message: "TikTok access token is no longer valid. Reconnect your account.",
        };
      }
      return {
        ok: false,
        status: "error",
        message: `TikTok verification failed: ${code || "invalid_response"}`,
      };
    }

    const user =
      isRecord(payload.data) && isRecord(payload.data.user)
        ? payload.data.user
        : null;

    if (
      user &&
      typeof user.open_id === "string" &&
      user.open_id !== account.provider_account_id
    ) {
      return {
        ok: false,
        status: "error",
        message: "TikTok returned a different account than the one connected.",
      };
    }

    return { ok: true };
  } catch (error) {
    if (error instanceof ReconnectRequiredError) {
      return { ok: false, status: "expired", message: error.message };
    }

    return {
      ok: false,
      status: "error",
      message:
        error instanceof Error
          ? error.message.slice(0, 200)
          : "TikTok verification failed.",
    };
  }
}

export const tiktokAdapter: SocialAdapter = {
  provider: "tiktok",
  verify: verifyTikTokAccount,
};