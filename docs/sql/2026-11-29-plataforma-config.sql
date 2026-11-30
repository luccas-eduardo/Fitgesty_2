-- Migração — Configuração da plataforma (planos SaaS e despesas do superadmin)
-- ATENÇÃO: NÃO executar pelo app. Rodar manualmente no SQL Editor do Supabase, ANTES do merge.
--
-- Até agora os planos SaaS e as despesas da plataforma ficavam no navegador do superadmin
-- (localStorage). Esta tabela guarda essa configuração no servidor. Uma linha por chave:
--   'planos_saas'          -> lista de planos [{id, nome, preco}]
--   'despesas_plataforma'  -> lista de despesas [{id, mes, categoria, descricao, valor}]
-- Segurança: a tabela é usada só pelo backend via SUPABASE_KEY (ver docs/DEPLOY-RENDER.md, RLS).

CREATE TABLE IF NOT EXISTS plataforma_config (
  chave text PRIMARY KEY,
  valor jsonb NOT NULL,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
