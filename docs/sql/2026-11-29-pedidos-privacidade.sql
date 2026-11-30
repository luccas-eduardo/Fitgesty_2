-- Migração — Pedidos de privacidade (LGPD: acesso, correção ou exclusão)
-- ATENÇÃO: NÃO executar pelo app. Rodar manualmente no SQL Editor do Supabase, ANTES do merge.
--
-- Os pedidos vêm do formulário público da landing page (rota POST /api/privacidade/pedidos,
-- com limite de tentativas por IP) e são lidos/atualizados só pelo superadmin.
-- Segurança: a tabela é acessada só pelo backend via SUPABASE_KEY (ver docs/DEPLOY-RENDER.md, RLS).

CREATE TABLE IF NOT EXISTS pedidos_privacidade (
  id uuid PRIMARY KEY,
  nome text NOT NULL,
  contato text NOT NULL,
  tipo text NOT NULL,
  observacao text,
  status text NOT NULL DEFAULT 'aberto',
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pedidos_privacidade_criado
  ON pedidos_privacidade (criado_em DESC);
