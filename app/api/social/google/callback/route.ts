import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { consumeOAuthState } from "@/lib/social/oauth-state";
import { decryptSocialToken, encryptSocialToken } from "@/lib/social/crypto";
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

async function readGoogleJson(response: Response, stage: string): Promise<JsonRecord> {
  const payload: unknown = await response.json().catch(() => null);
  if (!isRecord(payload)) {
    throw new Error(`Google ${stage} returned an invalid response.`);
  }

  if (!response.ok) {
    const errorCode =
      typeof payload.error === "string" ? payload.error.slice(0, 80) : `http_${response.status}`;
    throw new Error(`Google ${stage} failed: ${errorCode}`);
  }

  return payload;
}

function expiryDate(seconds: unknown): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }
  return new Date(Date.now() + seconds * 1000).toISOString();
}

function redirectTo(request: Request, result: string, returnPath = "/settings") {
  const base = process.env.APP_BASE_URL?.trim() || new URL(request.url).origin;
  const url = new URL(returnPath, base);
  url.searchParams.set("social", result);
  url.searchParams.set("provider", "google");
  const response = NextResponse.redirect(url);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

function loginRedirect(request: Request) {
  const base = process.env.APP_BASE_URL?.trim() || new URL(request.url).origin;
  const url = new URL("/login", base);
  url.searchParams.set("next", "/settings");
  const response = NextResponse.redirect(url);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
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
      provider: "google",
    });

    if (!consumed) return redirectTo(request, "invalid-state");
    returnPath = consumed.returnPath;

    if (providerError) return redirectTo(request, "cancelled", returnPath);
    if (!code || code.length > 4096) {
      return redirectTo(request, "invalid-callback", returnPath);
    }

    if (!consumed.codeVerifierEncrypted) {
      throw new Error("Google PKCE verifier is missing.");
    }
    const codeVerifier = decryptSocialToken(consumed.codeVerifierEncrypted);
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) {
      throw new Error("Google PKCE verifier is invalid.");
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

    stage = "token_exchange";
    const tokenForm = new URLSearchParams({
      client_id: requiredEnv("GOOGLE_CLIENT_ID"),
      client_secret: requiredEnv("GOOGLE_CLIENT_SECRET"),
      code,
      code_verifier: codeVerifier,
      grant_type: "authorization_code",
      redirect_uri: getSocialRedirectUri("google"),
    });

    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "Cache-Control": "no-cache",
      },
      body: tokenForm.toString(),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const tokenData = await readGoogleJson(tokenResponse, "token exchange");

    const accessToken = tokenData.access_token;
    const refreshToken = tokenData.refresh_token;
    if (
      typeof accessToken !== "string" || !accessToken.length || accessToken.length > 10000 ||
      (refreshToken !== undefined &&
        (typeof refreshToken !== "string" || !refreshToken.length || refreshToken.length > 10000))
    ) {
      throw new Error("Google returned invalid OAuth tokens.");
    }

    stage = "identity";
    const identityResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "Cache-Control": "no-store",
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const identity = await readGoogleJson(identityResponse, "identity request");
    const subject = identity.sub;
    if (typeof subject !== "string" || !subject.length || subject.length > 255) {
      throw new Error("Google did not return a valid account identifier.");
    }

    stage = "youtube_channel";
    const channelUrl = new URL("https://www.googleapis.com/youtube/v3/channels");
    channelUrl.searchParams.set("part", "id,snippet");
    channelUrl.searchParams.set("mine", "true");
    const channelResponse = await fetch(channelUrl.toString(), {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "Cache-Control": "no-store",
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const channelPayload = await readGoogleJson(channelResponse, "YouTube channel request");
    const channels = channelPayload.items;
    const channel = Array.isArray(channels) && isRecord(channels[0]) ? channels[0] : null;
    const snippet = channel && isRecord(channel.snippet) ? channel.snippet : null;
    const channelId = channel?.id;
    if (typeof channelId !== "string" || !channelId.length) {
      throw new Error("No YouTube channel was found for this Google account.");
    }

    const channelName = typeof snippet?.title === "string" ? snippet.title.trim() : "";
    const customUrl = typeof snippet?.customUrl === "string" ? snippet.customUrl : null;
    const thumbnails = snippet && isRecord(snippet.thumbnails) ? snippet.thumbnails : null;
    const defaultThumbnail = thumbnails && isRecord(thumbnails.default) ? thumbnails.default : null;
    const channelAvatar = typeof defaultThumbnail?.url === "string" ? defaultThumbnail.url : null;
    const identityPicture = typeof identity.picture === "string" ? identity.picture : null;
    const avatarUrl = [channelAvatar, identityPicture].find(
      (value): value is string => typeof value === "string" && value.startsWith("https://")
    ) ?? null;

    stage = "encrypt";
    const encryptedAccessToken = encryptSocialToken(accessToken);
    const encryptedRefreshToken =
      typeof refreshToken === "string" ? encryptSocialToken(refreshToken) : null;
    const now = new Date().toISOString();
    const admin = createAdminClient();

    // Google may omit refresh_token on a later consent. Preserve the existing encrypted value.
    stage = "existing_account";
    const { data: existing, error: existingError } = await admin
      .from("social_accounts")
      .select("refresh_token_encrypted,refresh_token_expires_at")
      .eq("user_id", user.id)
      .eq("provider", "google")
      .eq("provider_account_id", subject)
      .maybeSingle();
    if (existingError) throw new Error("Could not check the existing Google connection.");

    const grantedScopes =
      typeof tokenData.scope === "string"
        ? tokenData.scope.split(/\s+/).map((scope) => scope.trim()).filter(Boolean)
        : [];

    const row = {
      user_id: user.id,
      provider: "google",
      provider_account_id: subject,
      account_name: channelName ||
        (typeof identity.name === "string" && identity.name.trim()) ||
        (typeof identity.email === "string" && identity.email.trim()) ||
        "YouTube account",
      username: customUrl,
      avatar_url: avatarUrl,
      scopes: grantedScopes,
      token_type: typeof tokenData.token_type === "string" ? tokenData.token_type : "Bearer",
      access_token_encrypted: encryptedAccessToken,
      refresh_token_encrypted: encryptedRefreshToken ?? existing?.refresh_token_encrypted ?? null,
      token_expires_at: expiryDate(tokenData.expires_in),
      refresh_token_expires_at:
        expiryDate(tokenData.refresh_token_expires_in) ?? existing?.refresh_token_expires_at ?? null,
      status: "active",
      metadata: {
        integration_type: "google_youtube_oauth",
        youtube_channel_id: channelId,
        youtube_channel_name: channelName || null,
        google_email: typeof identity.email === "string" ? identity.email : null,
      },
      connected_at: now,
      updated_at: now,
    };

    stage = "db_upsert";
    const { error: saveError } = await admin
      .from("social_accounts")
      .upsert([row], { onConflict: "user_id,provider,provider_account_id" });
    if (saveError) {
      throw new Error(`Could not securely save Google connection: ${saveError.code}`);
    }

    return redirectTo(request, "connected", returnPath);
  } catch {
    console.error("[google-callback] failed at stage:", stage);
    return redirectTo(request, "connection-failed", returnPath);
  }
}
