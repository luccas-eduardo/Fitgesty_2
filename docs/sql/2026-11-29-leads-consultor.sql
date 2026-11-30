-- Migração Onda 3A — Consultor B2B e novos campos de qualificação em leads_demonstracao
-- Executar manualmente no SQL Editor do Supabase de produção antes de publicar o código da Onda 3A.
--
-- Decisão de tipo para `modalidades`: jsonb.
-- Motivo: o backend envia array JSON válido via PostgREST (comportamento 1:1 com backend/local-db.js),
-- evita parse manual e permite filtros/índices futuros (ex.: @> '["Pilates"]'::jsonb).

ALTER TABLE leads_demonstracao
  ALTER COLUMN segmento DROP NOT NULL;

ALTER TABLE leads_demonstracao
  ADD COLUMN IF NOT EXISTS situacao_negocio text,
  ADD COLUMN IF NOT EXISTS modalidades jsonb,
  ADD COLUMN IF NOT EXISTS objetivo text,
  ADD COLUMN IF NOT EXISTS nome_academia text,
  ADD COLUMN IF NOT EXISTS cidade text,
  ADD COLUMN IF NOT EXISTS observacao text,
  ADD COLUMN IF NOT EXISTS consentimento_lgpd boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS consentimento_em timestamptz;
