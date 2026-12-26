import "server-only";

import { decryptSocialToken } from "@/lib/social/crypto";
import { saveAccountTokens, type SocialAccountRow } from "@/lib/social/accounts";
import {
  ReconnectRequiredError,
  type SocialAdapter,
  type VerifyResult,
} from "@/lib/social/adapters/types";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

function expiryDate(seconds: unknown, fallback: string | null = null): string | null {
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
    ? new Date(Date.now() + seconds * 1000).toISOString()
    : fallback;
}

async function readGoogleJson(response: Response): Promise<JsonRecord | null> {
  const payload: unknown = await response.json().catch(() => null);
  return isRecord(payload) ? payload : null;
}

export async function getGoogleAccessToken(account: SocialAccountRow): Promise<string> {
  const expiry = account.token_expires_at ? Date.parse(account.token_expires_at) : 0;
  if (Number.isFinite(expiry) && expiry > Date.now() + 2 * 60 * 1000) {
    return decryptSocialToken(account.access_token_encrypted);
  }

  if (!account.refresh_token_encrypted) {
    throw new ReconnectRequiredError("Google authorization expired. Reconnect your Google account.");
  }

  const refreshExpiry = account.refresh_token_expires_at
    ? Date.parse(account.refresh_token_expires_at)
    : 0;
  if (Number.isFinite(refreshExpiry) && refreshExpiry > 0 && refreshExpiry <= Date.now()) {
    throw new ReconnectRequiredError("Google refresh authorization expired. Reconnect your account.");
  }

  const form = new URLSearchParams({
    client_id: requiredEnv("GOOGLE_CLIENT_ID"),
    client_secret: requiredEnv("GOOGLE_CLIENT_SECRET"),
    grant_type: "refresh_token",
    refresh_token: decryptSocialToken(account.refresh_token_encrypted),
  });

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      "Cache-Control": "no-cache",
    },
    body: form.toString(),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const payload = await readGoogleJson(response);
  const accessTokenValue = payload?.access_token;
  if (!response.ok || typeof accessTokenValue !== "string") {
    if (payload?.error === "invalid_grant") {
      throw new ReconnectRequiredError("Google authorization was revoked or expired. Reconnect your account.");
    }
    throw new Error(`Google token refresh failed: http_${response.status}`);
  }

  const accessToken = accessTokenValue;
  if (!accessToken.length || accessToken.length > 10000) {
    throw new Error("Google returned an invalid refreshed access token.");
  }

  await saveAccountTokens(account, {
    accessToken,
    ...(typeof payload?.refresh_token === "string" ? { refreshToken: payload.refresh_token } : {}),
    expiresAt: expiryDate(payload?.expires_in),
    scopes: typeof payload?.scope === "string"
      ? payload.scope.split(/\s+/).map((scope) => scope.trim()).filter(Boolean)
      : undefined,
  });

  return accessToken;
}

export async function verifyGoogleAccount(account: SocialAccountRow): Promise<VerifyResult> {
  try {
    const accessToken = await getGoogleAccessToken(account);
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      "Cache-Control": "no-store",
    };

    const identityResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (identityResponse.status === 401) {
      return { ok: false, status: "expired", message: "Google authorization expired. Reconnect your account." };
    }
    const identity = await readGoogleJson(identityResponse);
    if (!identityResponse.ok || !identity || typeof identity.sub !== "string") {
      return { ok: false, status: "error", message: `Google account verification failed (HTTP ${identityResponse.status}).` };
    }
    if (identity.sub !== account.provider_account_id) {
      return { ok: false, status: "error", message: "Google returned a different account than the one connected." };
    }

    const channelUrl = new URL("https://www.googleapis.com/youtube/v3/channels");
    channelUrl.searchParams.set("part", "id");
    channelUrl.searchParams.set("mine", "true");
    const channelResponse = await fetch(channelUrl.toString(), {
      headers,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const channelPayload = await readGoogleJson(channelResponse);
    if (
      !channelResponse.ok ||
      !channelPayload ||
      !Array.isArray(channelPayload.items) ||
      !channelPayload.items.some(
        (item) => isRecord(item) && typeof item.id === "string" && item.id.length > 0
      )
    ) {
      return { ok: false, status: "error", message: `YouTube channel verification failed (HTTP ${channelResponse.status}).` };
    }

    return { ok: true };
  } catch (error) {
    if (error instanceof ReconnectRequiredError) {
      return { ok: false, status: "expired", message: error.message };
    }
    return {
      ok: false,
      status: "error",
      message: error instanceof Error ? error.message.slice(0, 200) : "Google account verification failed.",
    };
  }
}

export const googleAdapter: SocialAdapter = {
  provider: "google",
  verify: verifyGoogleAccount,
};
