-- Migração — Prova do consentimento do dado de acessibilidade (LGPD art. 8º §2º)
-- ATENÇÃO: NÃO executar pelo app. Rodar manualmente no SQL Editor do Supabase, ANTES do merge.
-- accessibility_consent_at: quando o titular autorizou; accessibility_consent_by: id de quem gravou
-- (o próprio aluno no portal, ou o gestor no painel). Ficam nulos quando o campo é esvaziado.
ALTER TABLE members
  ADD COLUMN IF NOT EXISTS accessibility_consent_at timestamptz,
  ADD COLUMN IF NOT EXISTS accessibility_consent_by text;
