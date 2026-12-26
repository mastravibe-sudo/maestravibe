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

const GRAPH_URL = "https://graph.threads.net";

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expiryDate(seconds: unknown): string {
  if (
    typeof seconds !== "number" ||
    !Number.isFinite(seconds) ||
    seconds <= 0
  ) {
    throw new Error("Threads returned an invalid token expiry.");
  }

  return new Date(Date.now() + seconds * 1000).toISOString();
}

async function readThreadsResponse(response: Response): Promise<JsonRecord> {
  const payload: unknown = await response.json().catch(() => null);

  if (!isRecord(payload) || !response.ok || payload.error) {
    const error = isRecord(payload) && isRecord(payload.error)
      ? payload.error
      : null;

    const code =
      error && typeof error.code === "number"
        ? error.code
        : response.status;

    throw new Error(`Threads API request failed (${code}).`);
  }

  return payload;
}

// Refreshes tokens before expiry. Threads long-lived tokens are valid
// for approximately 60 days; refreshing within the final 7 days ensures
// the token is already older than the API's 24-hour minimum.
export async function getThreadsAccessToken(
  account: SocialAccountRow
): Promise<string> {
  const currentToken = decryptSocialToken(account.access_token_encrypted);
  const expiry = account.token_expires_at
    ? Date.parse(account.token_expires_at)
    : 0;

  if (!Number.isFinite(expiry) || expiry <= Date.now()) {
    throw new ReconnectRequiredError(
      "Threads authorization expired. Reconnect your account."
    );
  }

  if (expiry > Date.now() + 7 * 24 * 60 * 60 * 1000) {
    return currentToken;
  }

  const url = new URL("/refresh_access_token", GRAPH_URL);
  url.searchParams.set("grant_type", "th_refresh_token");
  url.searchParams.set("access_token", currentToken);

  const response = await fetch(url.toString(), {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    redirect: "error",
  });

  const payload = await readThreadsResponse(response);
  const accessToken = payload.access_token;

  if (typeof accessToken !== "string" || !accessToken.length) {
    throw new Error("Threads did not return a refreshed access token.");
  }

  await saveAccountTokens(account, {
    accessToken,
    expiresAt: expiryDate(payload.expires_in),
  });

  return accessToken;
}

export async function verifyThreadsAccount(
  account: SocialAccountRow
): Promise<VerifyResult> {
  try {
    const accessToken = await getThreadsAccessToken(account);
    const url = new URL("/v1.0/me", GRAPH_URL);
    url.searchParams.set("fields", "id,username");

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
      redirect: "error",
    });

    const profile = await readThreadsResponse(response);

    if (
      typeof profile.id !== "string" ||
      profile.id !== account.provider_account_id
    ) {
      return {
        ok: false,
        status: "revoked",
        message: "Threads account authorization is no longer valid. Reconnect it.",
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
          : "Threads verification failed.",
    };
  }
}

export const threadsAdapter: SocialAdapter = {
  provider: "threads",
  verify: verifyThreadsAccount,
};