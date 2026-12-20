import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { consumeOAuthState } from "@/lib/social/oauth-state";
import { encryptSocialToken } from "@/lib/social/crypto";
import { getSocialRedirectUri } from "@/lib/social/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type JsonRecord = Record<string, unknown>;

type PagesResponse = {
  data?: JsonRecord[];
  paging?: { next?: string };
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

function redirectTo(
  request: Request,
  result: string,
  returnPath = "/settings",
  extra?: Record<string, string>
) {
  const base = process.env.APP_BASE_URL?.trim() || new URL(request.url).origin;
  const url = new URL(returnPath, base);

  url.searchParams.set("social", result);
  url.searchParams.set("provider", "facebook");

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
  const base = process.env.APP_BASE_URL?.trim() || new URL(request.url).origin;
  const url = new URL("/login", base);
  url.searchParams.set("next", "/settings");
  return NextResponse.redirect(url);
}

async function readMetaJson(response: Response): Promise<JsonRecord> {
  const payload: unknown = await response.json().catch(() => null);

  if (!isRecord(payload) || !response.ok || payload.error) {
    const metaErr =
      isRecord(payload) && isRecord(payload.error) ? payload.error : null;
    const safeInfo = {
      http_status: response.status,
      type: metaErr && typeof metaErr.type === "string" ? metaErr.type : null,
      code: metaErr && typeof metaErr.code === "number" ? metaErr.code : null,
      subcode:
        metaErr && typeof metaErr.error_subcode === "number"
          ? metaErr.error_subcode
          : null,
      message:
        metaErr && typeof metaErr.message === "string"
          ? metaErr.message.slice(0, 300)
          : null,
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
    return redirectTo(request, "invalid-state");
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
      provider: "facebook",
    });

    if (!consumed) {
      return redirectTo(request, "invalid-state");
    }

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

    const version = getApiVersion();
    const tokenUrl = `https://graph.facebook.com/${version}/oauth/access_token`;

    stage = "token_exchange";
    const exchangeUrl = new URL(tokenUrl);
    exchangeUrl.searchParams.set("client_id", requiredEnv("META_APP_ID"));
    exchangeUrl.searchParams.set("client_secret", requiredEnv("META_APP_SECRET"));
    exchangeUrl.searchParams.set("code", code);
    exchangeUrl.searchParams.set("redirect_uri", getSocialRedirectUri("facebook"));

    const shortData = await readMetaJson(
      await fetch(exchangeUrl.toString(), {
        method: "GET",
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/json" },
      })
    );

    const shortToken = shortData.access_token;
    if (typeof shortToken !== "string" || !shortToken.length) {
      throw new Error("Meta did not return a user access token.");
    }

    stage = "long_lived_token";
    const longUrl = new URL(tokenUrl);
    longUrl.searchParams.set("grant_type", "fb_exchange_token");
    longUrl.searchParams.set("client_id", requiredEnv("META_APP_ID"));
    longUrl.searchParams.set("client_secret", requiredEnv("META_APP_SECRET"));
    longUrl.searchParams.set("fb_exchange_token", shortToken);

    const longData = await readMetaJson(
      await fetch(longUrl.toString(), {
        method: "GET",
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/json" },
      })
    );

    const userToken = longData.access_token;
    if (typeof userToken !== "string" || !userToken.length) {
      throw new Error("Meta did not return a long-lived user token.");
    }

    stage = "permissions";
    const permUrl = new URL(`https://graph.facebook.com/${version}/me/permissions`);
    const permData = await graphGet<{ data?: JsonRecord[] }>(permUrl, userToken);

    const grantedScopes = (Array.isArray(permData.data) ? permData.data : [])
      .filter(
        (p) => typeof p.permission === "string" && p.status === "granted"
      )
      .map((p) => p.permission as string);

    stage = "page_discovery";
    let nextUrl: URL | null = new URL(
      `https://graph.facebook.com/${version}/me/accounts`
    );
    nextUrl.searchParams.set("fields", "id,name,picture.type(large){url},tasks,access_token");
    nextUrl.searchParams.set("limit", "100");

    const pages = new Map<
      string,
      { name: string; avatar: string | null; tasks: string[]; token: string }
    >();
    let pageCount = 0;

    while (nextUrl && pageCount < 25) {
      pageCount += 1;

      const result: PagesResponse = await graphGet<PagesResponse>(nextUrl, userToken);

      for (const page of Array.isArray(result.data) ? result.data : []) {
        if (typeof page.id !== "string" || !page.id.length) continue;
        if (typeof page.access_token !== "string" || !page.access_token.length) continue;

        const picture =
          isRecord(page.picture) &&
          isRecord(page.picture.data) &&
          typeof page.picture.data.url === "string" &&
          page.picture.data.url.startsWith("https://")
            ? page.picture.data.url
            : null;

        pages.set(page.id, {
          name:
            typeof page.name === "string" && page.name.length
              ? page.name
              : "Facebook Page",
          avatar: picture,
          tasks: Array.isArray(page.tasks)
            ? page.tasks.filter((t): t is string => typeof t === "string")
            : [],
          token: page.access_token,
        });
      }

      if (typeof result.paging?.next === "string") {
        const candidate: URL = new URL(result.paging.next);

        if (
          candidate.protocol !== "https:" ||
          candidate.hostname !== "graph.facebook.com" ||
          candidate.pathname !== `/${version}/me/accounts`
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
      throw new Error("Facebook Page pagination limit exceeded.");
    }

    if (pages.size === 0) {
      return redirectTo(request, "no-facebook-pages", returnPath);
    }

    stage = "encrypt";
    const now = new Date().toISOString();

    const rows = Array.from(pages.entries()).map(([pageId, page]) => ({
      user_id: user.id,
      provider: "facebook",
      provider_account_id: pageId,
      account_name: page.name,
      username: null,
      avatar_url: page.avatar,
      scopes: grantedScopes,
      token_type: "page",
      access_token_encrypted: encryptSocialToken(page.token),
      refresh_token_encrypted: null,
      token_expires_at: null,
      refresh_token_expires_at: null,
      status: "active",
      metadata: {
        integration_type: "facebook_page",
        tasks: page.tasks,
      },
      connected_at: now,
      updated_at: now,
    }));

    stage = "db_upsert";
    const admin = createAdminClient();

    const { error: saveError } = await admin
      .from("social_accounts")
      .upsert(rows, { onConflict: "user_id,provider,provider_account_id" });

    if (saveError) {
      throw new Error(
        "Could not securely save Facebook Pages: " +
          saveError.code +
          " " +
          String(saveError.message).slice(0, 300)
      );
    }

    return redirectTo(request, "connected", returnPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    console.error("[facebook-callback] failed at stage:", stage, "-", message);
    return redirectTo(request, "connection-failed", returnPath, {
      stage,
      detail: message.slice(0, 200),
    });
  }
}