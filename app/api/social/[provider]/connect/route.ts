import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import {
  createOAuthState,
  type SocialProvider,
} from "@/lib/social/oauth-state";
import { getSocialAuthorization } from "@/lib/social/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROVIDERS: SocialProvider[] = [
  "facebook",
  "instagram",
  "threads",
  "tiktok",
  "google",
];

function isProvider(value: string): value is SocialProvider {
  return PROVIDERS.includes(value as SocialProvider);
}

function settingsRedirect(request: Request, result: string, provider?: string) {
  const url = new URL("/settings", request.url);
  url.searchParams.set("social", result);
  if (provider) url.searchParams.set("provider", provider);

  const response = NextResponse.redirect(url);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ provider: string }> }
) {
  const { provider: rawProvider } = await context.params;

  if (!isProvider(rawProvider)) {
    return Response.json({ error: "Unsupported social provider." }, { status: 404 });
  }

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();

  if (authError || !user) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", "/settings");
    return NextResponse.redirect(login);
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("account_status")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    return settingsRedirect(request, "account-check-failed", rawProvider);
  }

  if (profile?.account_status !== "approved") {
    return settingsRedirect(request, "account-not-approved", rawProvider);
  }

  try {
    // Google web-server OAuth uses PKCE. Other providers use their
    // documented web authorization flow.
    const codeVerifier = rawProvider === "google"
      ? randomBytes(32).toString("base64url")
      : undefined;

    // Check provider credentials before creating a state record.
    getSocialAuthorization(rawProvider, "configuration-check", codeVerifier);

    const state = await createOAuthState({
      userId: user.id,
      provider: rawProvider,
      returnPath: "/settings",
      codeVerifier,
    });

    const authorization = getSocialAuthorization(
      rawProvider,
      state,
      codeVerifier
    );

    const response = NextResponse.redirect(authorization.url);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch {
    return settingsRedirect(request, "provider-not-configured", rawProvider);
  }
}