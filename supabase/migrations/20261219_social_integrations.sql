-- Maestra Vibe: secure social platform connections and OAuth state.

CREATE TABLE IF NOT EXISTS public.social_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,

  provider text NOT NULL CHECK (
    provider IN ('facebook', 'instagram', 'threads', 'tiktok', 'google')
  ),

  provider_account_id text NOT NULL,
  account_name text,
  username text,
  avatar_url text,

  scopes text[] NOT NULL DEFAULT '{}',
  token_type text,

  access_token_encrypted text NOT NULL,
  refresh_token_encrypted text,

  token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,

  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'expired', 'revoked', 'error')
  ),

  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  connected_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  UNIQUE (user_id, provider, provider_account_id)
);

CREATE INDEX IF NOT EXISTS idx_social_accounts_user_provider
  ON public.social_accounts(user_id, provider);

ALTER TABLE public.social_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS social_accounts_select_own
  ON public.social_accounts;

CREATE POLICY social_accounts_select_own
  ON public.social_accounts
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

-- Tokens must never be readable through the browser Supabase client.
-- All account reads and writes go through authenticated server API routes.
REVOKE ALL ON public.social_accounts FROM anon, authenticated;
GRANT ALL ON public.social_accounts TO service_role;


-- Short-lived OAuth state records.
-- State hashes are stored, never raw OAuth state values.

CREATE TABLE IF NOT EXISTS public.social_oauth_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,

  provider text NOT NULL CHECK (
    provider IN ('facebook', 'instagram', 'threads', 'tiktok', 'google')
  ),

  state_hash text NOT NULL UNIQUE,
  code_verifier_encrypted text,
  return_path text NOT NULL DEFAULT '/settings',

  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_social_oauth_states_expiry
  ON public.social_oauth_states(expires_at);

CREATE INDEX IF NOT EXISTS idx_social_oauth_states_user
  ON public.social_oauth_states(user_id);

ALTER TABLE public.social_oauth_states ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.social_oauth_states FROM anon, authenticated;
GRANT ALL ON public.social_oauth_states TO service_role;


COMMENT ON TABLE public.social_accounts IS
  'Connected social platform accounts. Provider tokens are AES-GCM encrypted server-side.';

COMMENT ON TABLE public.social_oauth_states IS
  'Short-lived server-only OAuth state and PKCE records.';
