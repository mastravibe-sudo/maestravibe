import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { consumeOAuthState } from "@/lib/social/oauth-state";
import { encryptSocialToken } from "@/lib/social/crypto";
import { getSocialRedirectUri } from "@/lib/social/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

async function readTikTokJson(
  response: Response,
  stage: string
): Promise<JsonRecord> {
  const payload: unknown = await response.json().catch(() => null);

  if (!isRecord(payload)) {
    throw new Error(`TikTok ${stage} returned an invalid response.`);
  }

  const apiError = payload.error;
  let errorCode: string | null = null;
  let errorMessage: string | null = null;

  if (isRecord(apiError)) {
    errorCode =
      typeof apiError.code === "string" ? apiError.code : null;
    errorMessage =
      typeof apiError.message === "string"
        ? apiError.message.slice(0, 200)
        : null;
  } else if (typeof apiError === "string" && apiError !== "ok") {
    errorCode = apiError;
    errorMessage =
      typeof payload.error_description === "string"
        ? payload.error_description.slice(0, 200)
        : null;
  }

  if (!response.ok || (errorCode && errorCode !== "ok")) {
    throw new Error(
      `TikTok ${stage} failed: HTTP ${response.status}, ` +
      `${errorCode || "api_error"}: ${errorMessage || "No details provided."}`
    );
  }

  return payload;
}

function expiryDate(value: unknown): string | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0
  ) {
    return null;
  }

  return new Date(Date.now() + value * 1000).toISOString();
}

function redirectTo(
  request: Request,
  result: string,
  returnPath = "/settings",
  extra?: Record<string, string>
) {
  const base =
    process.env.APP_BASE_URL?.trim() || new URL(request.url).origin;

  const url = new URL(returnPath, base);
  url.searchParams.set("social", result);
  url.searchParams.set("provider", "tiktok");

  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      url.searchParams.set(key, value);
    }
  }

  const response = NextResponse.redirect(url);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

function loginRedirect(request: Request) {
  const base =
    process.env.APP_BASE_URL?.trim() || new URL(request.url).origin;
  const url = new URL("/login", base);
  url.searchParams.set("next", "/settings");
  return NextResponse.redirect(url);
}

export async function GET(request: Request) {
  const callbackUrl = new URL(request.url);
  const state = callbackUrl.searchParams.get("state");
  const code = callbackUrl.searchParams.get("code");
  const providerError = callbackUrl.searchParams.get("error");

  if (!state) return redirectTo(request, "invalid-state");

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) return loginRedirect(request);

  let returnPath = "/settings";
  let stage = "init";

  try {
    stage = "oauth_state";

    const consumed = await consumeOAuthState({
      state,
      userId: user.id,
      provider: "tiktok",
    });

    if (!consumed) return redirectTo(request, "invalid-state");

    returnPath = consumed.returnPath;

    if (providerError) {
      return redirectTo(request, "cancelled", returnPath);
    }

    if (!code || code.length > 4096) {
      return redirectTo(request, "invalid-callback", returnPath);
    }

    stage = "account_check";

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("account_status")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError || profile?.account_status !== "approved") {
      return redirectTo(request, "account-not-approved", returnPath);
    }

    const clientKey = requiredEnv("TIKTOK_CLIENT_KEY");
    const clientSecret = requiredEnv("TIKTOK_CLIENT_SECRET");
    const redirectUri = getSocialRedirectUri("tiktok");

    stage = "token_exchange";

    const tokenForm = new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    });

    const tokenResponse = await fetch(
      "https://open.tiktokapis.com/v2/oauth/token/",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          "Cache-Control": "no-cache",
        },
        body: tokenForm.toString(),
        cache: "no-store",
        redirect: "error",
      }
    );

    const tokenData = await readTikTokJson(tokenResponse, "token exchange");

    const accessToken = tokenData.access_token;
    const refreshToken = tokenData.refresh_token;

    if (
      typeof accessToken !== "string" ||
      !accessToken.length ||
      typeof refreshToken !== "string" ||
      !refreshToken.length
    ) {
      throw new Error("TikTok did not return valid access and refresh tokens.");
    }

    const tokenOpenId =
      typeof tokenData.open_id === "string" ? tokenData.open_id : null;

    stage = "profile";

    const profileUrl = new URL("https://open.tiktokapis.com/v2/user/info/");
    profileUrl.searchParams.set(
      "fields",
      "open_id,display_name,avatar_url"
    );

    const profileResponse = await fetch(profileUrl.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
      redirect: "error",
    });

    const profilePayload = await readTikTokJson(
      profileResponse,
      "profile request"
    );

    const profileData = profilePayload.data;
    const tiktokUser =
      isRecord(profileData) && isRecord(profileData.user)
        ? profileData.user
        : null;

    if (!tiktokUser) {
      throw new Error("TikTok did not return a valid user profile.");
    }

    const accountId = tiktokUser.open_id;
    const displayName =
      typeof tiktokUser.display_name === "string"
        ? tiktokUser.display_name.trim()
        : "";

    if (
      typeof accountId !== "string" ||
      !accountId.length ||
      (tokenOpenId && tokenOpenId !== accountId)
    ) {
      throw new Error("TikTok returned an invalid or mismatched account ID.");
    }

    const avatarUrl =
      typeof tiktokUser.avatar_url === "string" &&
      tiktokUser.avatar_url.startsWith("https://")
        ? tiktokUser.avatar_url
        : null;

    const grantedScopeText =
      typeof tokenData.scope === "string"
        ? tokenData.scope
        : callbackUrl.searchParams.get("scopes") || "";

    const grantedScopes = grantedScopeText
      .split(",")
      .map((scope) => scope.trim())
      .filter(Boolean);

    stage = "encrypt";

    const encryptedAccessToken = encryptSocialToken(accessToken);
    const encryptedRefreshToken = encryptSocialToken(refreshToken);
    const now = new Date().toISOString();

    const row = {
      user_id: user.id,
      provider: "tiktok",
      provider_account_id: accountId,
      account_name: displayName || "TikTok account",
      username: null,
      avatar_url: avatarUrl,
      scopes: grantedScopes,
      token_type:
        typeof tokenData.token_type === "string"
          ? tokenData.token_type
          : "Bearer",
      access_token_encrypted: encryptedAccessToken,
      refresh_token_encrypted: encryptedRefreshToken,
      token_expires_at: expiryDate(tokenData.expires_in),
      refresh_token_expires_at: expiryDate(tokenData.refresh_expires_in),
      status: "active",
      metadata: {
        integration_type: "tiktok_login_kit",
        display_name: displayName || null,
      },
      connected_at: now,
      updated_at: now,
    };

    stage = "db_upsert";

    const admin = createAdminClient();
    const { error: saveError } = await admin
      .from("social_accounts")
      .upsert([row], {
        onConflict: "user_id,provider,provider_account_id",
      });

    if (saveError) {
      throw new Error(
        "Could not securely save TikTok connection: " +
          saveError.code +
          " " +
          String(saveError.message).slice(0, 200)
      );
    }

    return redirectTo(request, "connected", returnPath);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error";

    console.error("[tiktok-callback] failed at stage:", stage, "-", message);

    return redirectTo(request, "connection-failed", returnPath, {
      stage,
      detail: message.slice(0, 200),
    });
  }
}