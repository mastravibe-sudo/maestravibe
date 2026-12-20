import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { consumeOAuthState } from "@/lib/social/oauth-state";
import { encryptSocialToken } from "@/lib/social/crypto";
import { getSocialRedirectUri } from "@/lib/social/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type JsonRecord = Record<string, unknown>;

type InstagramAccount = {
  id?: unknown;
  username?: unknown;
};

type AssignedAccountsResponse = {
  data?: InstagramAccount[];
  paging?: {
    next?: string;
  };
};

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

function getApiVersion(): string {
  const version = requiredEnv("META_GRAPH_API_VERSION");

  if (!/^v\d+\.\d+$/.test(version)) {
    throw new Error("Invalid Meta Graph API version.");
  }

  return version;
}

function settingsRedirect(
  request: Request,
  result: string,
  returnPath = "/settings"
) {
  const base = process.env.APP_BASE_URL?.trim() || new URL(request.url).origin;
  const url = new URL(returnPath, base);

  url.searchParams.set("social", result);
  url.searchParams.set("provider", "instagram");

  const response = NextResponse.redirect(url);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");

  return response;
}

function loginRedirect(request: Request) {
  const base = process.env.APP_BASE_URL?.trim() || new URL(request.url).origin;
  const url = new URL("/login", base);

  url.searchParams.set("next", "/settings");

  return NextResponse.redirect(url);
}

async function readMetaJson(response: Response): Promise<JsonRecord> {
  const payload: unknown = await response.json().catch(() => null);

  if (!isRecord(payload) || !response.ok || payload.error) {
    const metaErr = isRecord(payload) && isRecord(payload.error) ? payload.error : null;
    const safeInfo = {
      http_status: response.status,
      type: metaErr && typeof metaErr.type === "string" ? metaErr.type : null,
      code: metaErr && typeof metaErr.code === "number" ? metaErr.code : null,
      subcode: metaErr && typeof metaErr.error_subcode === "number" ? metaErr.error_subcode : null,
      message: metaErr && typeof metaErr.message === "string" ? metaErr.message.slice(0, 300) : null,
    };
    throw new Error("Meta API request failed: " + JSON.stringify(safeInfo));
  }

  return payload;
}

async function graphGet<T extends JsonRecord>(
  url: URL,
  accessToken: string
): Promise<T> {
  url.searchParams.set("access_token", accessToken);

  const response = await fetch(url.toString(), {
    method: "GET",
    cache: "no-store",
    redirect: "error",
    headers: { Accept: "application/json" },
  });

  return (await readMetaJson(response)) as T;
}

export async function GET(request: Request) {
  const callbackUrl = new URL(request.url);
  const state = callbackUrl.searchParams.get("state");
  const code = callbackUrl.searchParams.get("code");
  const providerError = callbackUrl.searchParams.get("error");

  if (!state) {
    return settingsRedirect(request, "invalid-state");
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return loginRedirect(request);
  }

  let returnPath = "/settings";
  let stage = "init";

  try {
    stage = "oauth_state";
    const consumed = await consumeOAuthState({
      state,
      userId: user.id,
      provider: "instagram",
    });

    if (!consumed) {
      return settingsRedirect(request, "invalid-state");
    }

    returnPath = consumed.returnPath;

    if (providerError) {
      return settingsRedirect(request, "cancelled", returnPath);
    }

    if (!code || code.length > 4096) {
      return settingsRedirect(request, "invalid-callback", returnPath);
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("account_status")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError || profile?.account_status !== "approved") {
      return settingsRedirect(request, "account-not-approved", returnPath);
    }

    stage = "token_exchange";
    const version = getApiVersion();

    // Exchange the one-time authorization code on the server.
    const exchangeUrl = new URL(
      `https://graph.facebook.com/${version}/oauth/access_token`
    );

    exchangeUrl.searchParams.set("client_id", requiredEnv("META_APP_ID"));
    exchangeUrl.searchParams.set(
      "client_secret",
      requiredEnv("META_APP_SECRET")
    );
    exchangeUrl.searchParams.set("code", code);
    exchangeUrl.searchParams.set("redirect_uri", getSocialRedirectUri("instagram"));

    const exchangeResponse = await fetch(exchangeUrl.toString(), {
      method: "GET",
      cache: "no-store",
      redirect: "error",
      headers: { Accept: "application/json" },
    });

    const tokenData = await readMetaJson(exchangeResponse);
    const accessToken = tokenData.access_token;

    if (typeof accessToken !== "string" || !accessToken.length) {
      throw new Error("Meta did not return an access token.");
    }

    stage = "business_id";
    // Identify the business that authorized this integration.
    const meUrl = new URL(
      `https://graph.facebook.com/${version}/me`
    );

    meUrl.searchParams.set("fields", "client_business_id");

    const businessData = await graphGet<JsonRecord>(
      meUrl,
      accessToken
    );

    const clientBusinessId = businessData.client_business_id;

    if (
      typeof clientBusinessId !== "string" ||
      !clientBusinessId.length
    ) {
      throw new Error("Meta did not return the client business ID.");
    }

    stage = "account_discovery";
    // Discover every Instagram professional account shared by the business.
    let nextUrl: URL | null = new URL(
      `https://graph.facebook.com/${version}/me/assigned_instagram_accounts`
    );

    nextUrl.searchParams.set("fields", "id,username");

    const accounts = new Map<string, string | null>();
    let pageCount = 0;

    while (nextUrl && pageCount < 25) {
      pageCount += 1;

      const page: AssignedAccountsResponse = await graphGet<AssignedAccountsResponse>(
        nextUrl,
        accessToken
      );

      for (const account of Array.isArray(page.data) ? page.data : []) {
        if (typeof account.id !== "string" || !account.id.length) {
          continue;
        }

        const username =
          typeof account.username === "string" && account.username.length
            ? account.username
            : null;

        accounts.set(account.id, username);
      }

      if (typeof page.paging?.next === "string") {
        const candidate: URL = new URL(page.paging.next);

        if (
          candidate.protocol !== "https:" ||
          candidate.hostname !== "graph.facebook.com" ||
          candidate.pathname !==
            `/${version}/me/assigned_instagram_accounts`
        ) {
          throw new Error("Invalid Meta pagination URL.");
        }

        candidate.searchParams.delete("access_token");
        nextUrl = candidate;
      } else {
        nextUrl = null;
      }
    }

    if (nextUrl) {
      throw new Error("Instagram account pagination limit exceeded.");
    }

    if (accounts.size === 0) {
      return settingsRedirect(request, "no-instagram-assets", returnPath);
    }

    stage = "encrypt";
    const encryptedToken = encryptSocialToken(accessToken);
    const now = new Date().toISOString();

    const expiresIn =
      typeof tokenData.expires_in === "number" &&
      Number.isFinite(tokenData.expires_in) &&
      tokenData.expires_in > 0
        ? tokenData.expires_in
        : null;

    const tokenExpiresAt = expiresIn
      ? new Date(Date.now() + expiresIn * 1000).toISOString()
      : null;

    const configuredPermissions = [
      "instagram_basic",
      "instagram_content_publish",
      "instagram_manage_comments",
      "instagram_manage_messages",
      "instagram_manage_insights",
    ];

    const rows = Array.from(accounts.entries()).map(
      ([accountId, username]) => ({
        user_id: user.id,
        provider: "instagram",
        provider_account_id: accountId,
        account_name: username || "Instagram account",
        username,
        avatar_url: null,
        scopes: configuredPermissions,
        token_type:
          typeof tokenData.token_type === "string"
            ? tokenData.token_type
            : null,
        access_token_encrypted: encryptedToken,
        refresh_token_encrypted: null,
        token_expires_at: tokenExpiresAt,
        refresh_token_expires_at: null,
        status: "active",
        metadata: {
          integration_type: "business_integration_system_user",
          client_business_id: clientBusinessId,
          configuration_id: process.env.INSTAGRAM_LOGIN_CONFIG_ID || null,
        },
        connected_at: now,
        updated_at: now,
      })
    );

    stage = "db_upsert";
    const admin = createAdminClient();

    const { error: saveError } = await admin
      .from("social_accounts")
      .upsert(rows, {
        onConflict: "user_id,provider,provider_account_id",
      });

    if (saveError) {
      throw new Error("Could not securely save Instagram connection: " + saveError.code + " " + String(saveError.message).slice(0, 300));
    }

    return settingsRedirect(request, "connected", returnPath);
  } catch (error) {
    console.error("[instagram-callback] failed at stage:", stage, "-", error instanceof Error ? error.message : "unknown error");
    const failed = settingsRedirect(request, "connection-failed", returnPath);
    const failedUrl = new URL(failed.headers.get("location") as string);
    failedUrl.searchParams.set("stage", stage);
    failedUrl.searchParams.set(
      "detail",
      (error instanceof Error ? error.message : "unknown error").slice(0, 200)
    );
    const failedResponse = NextResponse.redirect(failedUrl);
    failedResponse.headers.set("Cache-Control", "no-store");
    failedResponse.headers.set("Referrer-Policy", "no-referrer");
    return failedResponse;
  }
}