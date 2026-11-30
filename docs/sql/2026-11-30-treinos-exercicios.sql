-- Migração — Exercícios concluídos no histórico de treinos (B6)
-- ATENÇÃO: NÃO executar pelo app. Rodar manualmente no SQL Editor do Supabase, ANTES do merge.
-- Segurança: coberta pelo RLS de treinos (ver docs/DEPLOY-RENDER.md).

ALTER TABLE treinos ADD COLUMN IF NOT EXISTS exercicios jsonb;
