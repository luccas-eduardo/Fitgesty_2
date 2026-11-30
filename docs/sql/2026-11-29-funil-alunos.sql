-- Migração Onda 3C — Funil de captação de alunos (Plano Pro)
-- ATENÇÃO: NÃO executar automaticamente em produção pelo app. Rodar manualmente
-- no SQL Editor do Supabase após revisar os comentários abaixo e ANTES do merge.
--
-- Decisão de tipo em `leads_alunos.academy_id`: uuid (padrão do app em backend/db.js,
-- que gera UUID via crypto.randomUUID() em createAcademyWithAdmin). Antes de executar,
-- confirme no Supabase:
--   SELECT data_type FROM information_schema.columns
--   WHERE table_name = 'academies' AND column_name = 'id';
-- Caso `academies.id` seja `text`, troque `uuid` para `text` em `id` e `academy_id`.
--
-- Segurança / acesso: segue o mesmo padrão das demais tabelas gerenciadas pelo
-- backend via `SUPABASE_KEY` (não criar policies permissivas para `anon`). Se todas
-- as tabelas usarem `service_role`, ative `ALTER TABLE leads_alunos ENABLE ROW LEVEL SECURITY;`
-- sem políticas abertas a clientes anônimos.

ALTER TABLE academies
  ADD COLUMN IF NOT EXISTS cidade text,
  ADD COLUMN IF NOT EXISTS uf varchar(2);

CREATE TABLE IF NOT EXISTS leads_alunos (
  id uuid PRIMARY KEY,
  academy_id uuid NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  nome text NOT NULL,
  whatsapp text NOT NULL,
  email text,
  cidade_informada text NOT NULL,
  modalidades jsonb NOT NULL,
  periodo_contato text NOT NULL,
  observacao text,
  consentimento_lgpd boolean NOT NULL DEFAULT false,
  consentimento_em timestamptz,
  origem_url text,
  dispositivo text,
  utm_source text,
  utm_campaign text,
  status text NOT NULL DEFAULT 'novo',
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_leads_alunos_academy_criado
  ON leads_alunos (academy_id, criado_em DESC);
