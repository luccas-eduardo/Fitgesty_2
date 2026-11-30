-- Migração — Fichas de treino (A/B/C...) por aluno
-- ATENÇÃO: rodar manualmente no SQL Editor do Supabase. Colunas inferidas de backend/db-treinos.js.
-- Se members.id / academies.id forem text no seu projeto, troque uuid por text.
CREATE TABLE IF NOT EXISTS fichas_treino (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  aluno_id uuid NOT NULL UNIQUE REFERENCES members(id) ON DELETE CASCADE,
  academy_id uuid REFERENCES academies(id) ON DELETE CASCADE,
  dados jsonb NOT NULL DEFAULT '{}'::jsonb,
  ativa text NOT NULL DEFAULT 'A',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fichas_treino_academy ON fichas_treino (academy_id);
ALTER TABLE fichas_treino ENABLE ROW LEVEL SECURITY;
