import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { encryptSocialToken } from "@/lib/social/crypto";

export type SocialAccountStatus = "active" | "expired" | "revoked" | "error";

export type SocialAccountRow = {
  id: string;
  user_id: string;
  provider: string;
  provider_account_id: string;
  account_name: string | null;
  username: string | null;
  scopes: string[];
  access_token_encrypted: string;
  refresh_token_encrypted: string | null;
  token_expires_at: string | null;
  refresh_token_expires_at: string | null;
  status: SocialAccountStatus;
  metadata: Record<string, unknown>;
};

const ACCOUNT_COLUMNS =
  "id,user_id,provider,provider_account_id,account_name,username,scopes,access_token_encrypted,refresh_token_encrypted,token_expires_at,refresh_token_expires_at,status,metadata";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidAccountId(value: string): boolean {
  return UUID_PATTERN.test(value);
}

// Loads one social account, but only if it belongs to this user.
export async function loadOwnedAccount(
  userId: string,
  accountId: string
): Promise<SocialAccountRow | null> {
  if (!userId || !isValidAccountId(accountId)) return null;

  const { data, error } = await createAdminClient()
    .from("social_accounts")
    .select(ACCOUNT_COLUMNS)
    .eq("id", accountId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw new Error("Could not load the social account.");

  return (data as unknown as SocialAccountRow | null) ?? null;
}

export async function setAccountStatus(
  account: Pick<SocialAccountRow, "id" | "user_id">,
  status: SocialAccountStatus
): Promise<void> {
  const { error } = await createAdminClient()
    .from("social_accounts")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", account.id)
    .eq("user_id", account.user_id);

  if (error) throw new Error("Could not update the social account status.");
}

export type RefreshedTokens = {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: string | null;
  refreshExpiresAt?: string | null;
  scopes?: string[];
};

// Saves newly refreshed tokens (encrypted) for an account the caller already owns.
export async function saveAccountTokens(
  account: Pick<SocialAccountRow, "id" | "user_id" | "provider">,
  tokens: RefreshedTokens
): Promise<void> {
  const update: Record<string, unknown> = {
    access_token_encrypted: encryptSocialToken(tokens.accessToken),
    status: "active",
    updated_at: new Date().toISOString(),
  };

  if (tokens.refreshToken) {
    update.refresh_token_encrypted = encryptSocialToken(tokens.refreshToken);
  }
  if (tokens.expiresAt !== undefined) {
    update.token_expires_at = tokens.expiresAt;
  }
  if (tokens.refreshExpiresAt !== undefined) {
    update.refresh_token_expires_at = tokens.refreshExpiresAt;
  }
  if (tokens.scopes && tokens.scopes.length) {
    update.scopes = tokens.scopes;
  }

  const { error } = await createAdminClient()
    .from("social_accounts")
    .update(update)
    .eq("id", account.id)
    .eq("user_id", account.user_id)
    .eq("provider", account.provider);

  if (error) throw new Error("Could not save refreshed tokens.");
}

// Deletes one account row. Returns false if it does not exist or is not owned by the user.
export async function deleteOwnedAccount(
  userId: string,
  accountId: string
): Promise<boolean> {
  if (!userId || !isValidAccountId(accountId)) return false;

  const { data, error } = await createAdminClient()
    .from("social_accounts")
    .delete()
    .eq("id", accountId)
    .eq("user_id", userId)
    .select("id");

  if (error) throw new Error("Could not disconnect the social account.");

  return Array.isArray(data) && data.length > 0;
}