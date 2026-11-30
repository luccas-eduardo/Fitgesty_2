-- Migração — Biometria WebAuthn FIDO2 com chave pública e verificação criptográfica
-- ATENÇÃO: NÃO executar pelo app. Rodar manualmente no SQL Editor do Supabase, ANTES do merge.
--
-- Não-destrutivo: linhas antigas da tabela biometrias sem public_key são preservadas e
-- apenas ignoradas pelo fluxo novo; a coluna users.biometric_credential_id não é apagada.

CREATE TABLE IF NOT EXISTS biometrias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  credential_id text NOT NULL UNIQUE,
  user_id text NOT NULL,
  academy_id text,
  label text,
  public_key text,
  alg integer,
  sign_count bigint NOT NULL DEFAULT 0,
  user_handle text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

ALTER TABLE biometrias ADD COLUMN IF NOT EXISTS public_key text;
ALTER TABLE biometrias ADD COLUMN IF NOT EXISTS alg integer;
ALTER TABLE biometrias ADD COLUMN IF NOT EXISTS sign_count bigint NOT NULL DEFAULT 0;
ALTER TABLE biometrias ADD COLUMN IF NOT EXISTS user_handle text;
ALTER TABLE biometrias ADD COLUMN IF NOT EXISTS last_used_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_biometrias_user ON biometrias (user_id);

ALTER TABLE biometrias ENABLE ROW LEVEL SECURITY;
