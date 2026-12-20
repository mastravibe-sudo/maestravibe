import "server-only";

import { createHash } from "node:crypto";
import type { SocialProvider } from "@/lib/social/oauth-state";

export type SocialAuthorization = {
  url: string;
  redirectUri: string;
  scopes: string[];
};

export function getSocialRedirectUri(provider: SocialProvider): string {
  const base = process.env.APP_BASE_URL?.trim();

  if (!base) {
    throw new Error("APP_BASE_URL is not configured.");
  }

  let origin: URL;
  try {
    origin = new URL(base);
  } catch {
    throw new Error("APP_BASE_URL is invalid.");
  }

  if (
    origin.protocol !== "https:" &&
    origin.hostname !== "localhost" &&
    origin.hostname !== "127.0.0.1"
  ) {
    throw new Error("Social OAuth requires an HTTPS application URL.");
  }

  if (origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("APP_BASE_URL must contain only the application origin.");
  }

  const callbacks: Record<SocialProvider, string> = {
    facebook: "/api/social/facebook/callback",
    instagram: "/api/social/instagram/callback",
    threads: "/api/social/threads/callback",
    tiktok: "/api/social/tiktok/callback",
    google: "/api/social/google/callback",
  };

  return new URL(callbacks[provider], origin.origin).toString();
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

export function getSocialAuthorization(
  provider: SocialProvider,
  state: string,
  codeVerifier?: string
): SocialAuthorization {
  const redirectUri = getSocialRedirectUri(provider);
  const params = new URLSearchParams();
  let endpoint: string;
  let scopes: string[];

  switch (provider) {
    case "facebook": {
      endpoint = `https://www.facebook.com/${requiredEnv("META_GRAPH_API_VERSION")}/dialog/oauth`;
      scopes = [
        "public_profile",
        "pages_show_list",
        "pages_read_engagement",
        "pages_manage_posts",
        "pages_read_user_content",
        "user_posts",
        "publish_video",
      ];

      params.set("client_id", requiredEnv("META_APP_ID"));
      params.set("redirect_uri", redirectUri);
      params.set("response_type", "code");
      params.set("scope", scopes.join(","));
      params.set("state", state);
      break;
    }

    case "instagram": {
      endpoint = "https://www.facebook.com/dialog/oauth";
      scopes = [
        "instagram_basic",
        "instagram_content_publish",
        "instagram_manage_comments",
        "instagram_manage_messages",
        "instagram_manage_insights",
      ];

      params.set("client_id", requiredEnv("META_APP_ID"));
      params.set("config_id", requiredEnv("INSTAGRAM_LOGIN_CONFIG_ID"));
      params.set("redirect_uri", redirectUri);
      params.set("response_type", "code");
      params.set("display", "popup");
      params.set("prompt", "login");
      params.set("state", state);
      break;
    }

    case "threads": {
      endpoint = "https://threads.net/oauth/authorize";
      scopes = [
        "threads_basic",
        "threads_content_publish",
        "threads_read_replies",
        "threads_manage_replies",
        "threads_manage_insights",
      ];

      params.set("client_id", requiredEnv("THREADS_APP_ID"));
      params.set("redirect_uri", redirectUri);
      params.set("response_type", "code");
      params.set("scope", scopes.join(","));
      params.set("state", state);
      break;
    }

    case "tiktok": {
      endpoint = "https://www.tiktok.com/v2/auth/authorize/";
      scopes = [
        "user.info.basic",
        "video.list",
        "video.upload",
        "video.publish",
      ];

      params.set("client_key", requiredEnv("TIKTOK_CLIENT_KEY"));
      params.set("redirect_uri", redirectUri);
      params.set("response_type", "code");
      params.set("scope", scopes.join(","));
      params.set("state", state);
      break;
    }

    case "google": {
      endpoint = "https://accounts.google.com/o/oauth2/v2/auth";
      scopes = [
        "openid",
        "email",
        "profile",
        "https://www.googleapis.com/auth/youtube.readonly",
        "https://www.googleapis.com/auth/youtube.upload",
        "https://www.googleapis.com/auth/yt-analytics.readonly",
      ];

      params.set("client_id", requiredEnv("GOOGLE_CLIENT_ID"));
      params.set("redirect_uri", redirectUri);
      params.set("response_type", "code");
      params.set("scope", scopes.join(" "));
      params.set("state", state);
      params.set("access_type", "offline");
      params.set("prompt", "consent");
      params.set("include_granted_scopes", "true");

      if (codeVerifier) {
        const challenge = createHash("sha256")
          .update(codeVerifier)
          .digest("base64url");

        params.set("code_challenge", challenge);
        params.set("code_challenge_method", "S256");
      }
      break;
    }
  }

  return {
    url: `${endpoint}?${params.toString()}`,
    redirectUri,
    scopes,
  };
}