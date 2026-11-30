-- Migração — Vencimento do plano do aluno e duração dos planos do dono
-- ATENÇÃO: NÃO executar pelo app. Rodar manualmente no SQL Editor do Supabase, ANTES do merge.
--
-- members.plan_end_date: data de vencimento do plano do aluno (antes ficava só no navegador do dono).
-- financeiro_config.planos_lista: lista de planos (nome, preço e duração em dias). Se a coluna
-- ainda não existir em produção, a linha abaixo a cria (jsonb).
ALTER TABLE members
  ADD COLUMN IF NOT EXISTS plan_end_date date;

ALTER TABLE financeiro_config
  ADD COLUMN IF NOT EXISTS planos_lista jsonb;
