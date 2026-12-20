import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptSocialToken } from "@/lib/social/crypto";

export type SocialProvider =
  | "facebook"
  | "instagram"
  | "threads"
  | "tiktok"
  | "google";

export type ConsumedOAuthState = {
  returnPath: string;
  codeVerifierEncrypted: string | null;
};

function hashState(state: string): string {
  return createHash("sha256").update(state, "utf8").digest("hex");
}

function safeReturnPath(value: string | undefined): string {
  if (
    !value ||
    value.length > 512 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    /[\r\n]/.test(value)
  ) {
    return "/settings";
  }

  return value;
}

export async function createOAuthState(input: {
  userId: string;
  provider: SocialProvider;
  returnPath?: string;
  codeVerifier?: string;
}): Promise<string> {
  if (!input.userId) {
    throw new Error("Authenticated user is required to connect a social account.");
  }

  const state = randomBytes(32).toString("base64url");
  const stateHash = hashState(state);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  const admin = createAdminClient();

  const { error } = await admin.from("social_oauth_states").insert({
    user_id: input.userId,
    provider: input.provider,
    state_hash: stateHash,
    code_verifier_encrypted: input.codeVerifier
      ? encryptSocialToken(input.codeVerifier)
      : null,
    return_path: safeReturnPath(input.returnPath),
    expires_at: expiresAt,
  });

  if (error) {
    throw new Error("Could not securely start social account authorization.");
  }

  return state;
}

export async function consumeOAuthState(input: {
  state: string;
  userId: string;
  provider: SocialProvider;
}): Promise<ConsumedOAuthState | null> {
  if (
    !input.userId ||
    typeof input.state !== "string" ||
    !/^[A-Za-z0-9_-]{40,60}$/.test(input.state)
  ) {
    return null;
  }

  const admin = createAdminClient();
  const now = new Date().toISOString();

  const { data, error } = await admin
    .from("social_oauth_states")
    .update({ consumed_at: now })
    .eq("state_hash", hashState(input.state))
    .eq("user_id", input.userId)
    .eq("provider", input.provider)
    .is("consumed_at", null)
    .gt("expires_at", now)
    .select("return_path,code_verifier_encrypted")
    .maybeSingle();

  if (error) {
    throw new Error("Could not verify social account authorization state.");
  }

  if (!data) return null;

  return {
    returnPath: safeReturnPath(data.return_path),
    codeVerifierEncrypted: data.code_verifier_encrypted,
  };
}