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

async function readThreadsJson(response: Response): Promise<JsonRecord> {
  const payload: unknown = await response.json().catch(() => null);

  if (!isRecord(payload) || !response.ok || payload.error) {
    const apiError =
      isRecord(payload) && isRecord(payload.error) ? payload.error : null;

    throw new Error(
      "Threads API request failed: " +
        JSON.stringify({
          http_status: response.status,
          code:
            apiError && typeof apiError.code === "number"
              ? apiError.code
              : null,
          message:
            apiError && typeof apiError.message === "string"
              ? apiError.message.slice(0, 250)
              : null,
        })
    );
  }

  return payload;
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
  url.searchParams.set("provider", "threads");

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
      provider: "threads",
    });

    if (!consumed) return redirectTo(request, "invalid-state");

    returnPath = consumed.returnPath;

    if (providerError) {
      return redirectTo(request, "cancelled", returnPath);
    }

    if (!code || code.length > 4096) {
      return redirectTo(request, "invalid-callback", returnPath);
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("account_status")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError || profile?.account_status !== "approved") {
      return redirectTo(request, "account-not-approved", returnPath);
    }

    const appId = requiredEnv("THREADS_APP_ID");
    const appSecret = requiredEnv("THREADS_APP_SECRET");
    const redirectUri = getSocialRedirectUri("threads");

    stage = "token_exchange";

    const tokenForm = new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    });

    const shortResponse = await fetch(
      "https://graph.threads.net/oauth/access_token",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: tokenForm.toString(),
        cache: "no-store",
        redirect: "error",
      }
    );

    const shortData = await readThreadsJson(shortResponse);
    const shortToken = shortData.access_token;

    if (typeof shortToken !== "string" || !shortToken.length) {
      throw new Error("Threads did not return a short-lived access token.");
    }

    stage = "long_lived_token";

    const longUrl = new URL("https://graph.threads.net/access_token");
    longUrl.searchParams.set("grant_type", "th_exchange_token");
    longUrl.searchParams.set("client_secret", appSecret);
    longUrl.searchParams.set("access_token", shortToken);

    const longResponse = await fetch(longUrl.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
    });

    const longData = await readThreadsJson(longResponse);
    const accessToken = longData.access_token;

    if (typeof accessToken !== "string" || !accessToken.length) {
      throw new Error("Threads did not return a long-lived access token.");
    }

    stage = "profile";

    const profileUrl = new URL("https://graph.threads.net/v1.0/me");
    profileUrl.searchParams.set(
      "fields",
      "id,username,threads_profile_picture_url"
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

    const threadsProfile = await readThreadsJson(profileResponse);
    const accountId = threadsProfile.id;
    const username = threadsProfile.username;

    if (
      typeof accountId !== "string" ||
      !accountId.length ||
      typeof username !== "string" ||
      !username.length
    ) {
      throw new Error("Threads did not return a valid user profile.");
    }

    stage = "encrypt";

    const encryptedToken = encryptSocialToken(accessToken);
    const now = new Date().toISOString();

    const expiresIn =
      typeof longData.expires_in === "number" &&
      Number.isFinite(longData.expires_in) &&
      longData.expires_in > 0
        ? longData.expires_in
        : null;

    const tokenExpiresAt = expiresIn
      ? new Date(Date.now() + expiresIn * 1000).toISOString()
      : null;

    const avatarUrl =
      typeof threadsProfile.threads_profile_picture_url === "string" &&
      threadsProfile.threads_profile_picture_url.startsWith("https://")
        ? threadsProfile.threads_profile_picture_url
        : null;

    const requestedScopes = [
      "threads_basic",
      "threads_content_publish",
      "threads_read_replies",
      "threads_manage_replies",
      "threads_manage_insights",
    ];

    const row = {
      user_id: user.id,
      provider: "threads",
      provider_account_id: accountId,
      account_name: `@${username}`,
      username,
      avatar_url: avatarUrl,
      scopes: requestedScopes,
      token_type:
        typeof longData.token_type === "string"
          ? longData.token_type
          : "bearer",
      access_token_encrypted: encryptedToken,
      refresh_token_encrypted: null,
      token_expires_at: tokenExpiresAt,
      refresh_token_expires_at: null,
      status: "active",
      metadata: {
        integration_type: "threads_oauth",
        token_lifetime: "long_lived",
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
        "Could not securely save Threads connection: " +
          saveError.code +
          " " +
          String(saveError.message).slice(0, 250)
      );
    }

    return redirectTo(request, "connected", returnPath);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error";

    console.error("[threads-callback] failed at stage:", stage, "-", message);

    return redirectTo(request, "connection-failed", returnPath, {
      stage,
      detail: message.slice(0, 200),
    });
  }
}