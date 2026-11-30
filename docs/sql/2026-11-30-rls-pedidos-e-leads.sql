-- Migração — Ativa RLS nas tabelas com dados pessoais de visitantes (LGPD)
-- ATENÇÃO: rodar manualmente no SQL Editor do Supabase.
-- O backend usa a chave service_role (ignora RLS); sem políticas, anon/authenticated ficam sem acesso.
ALTER TABLE pedidos_privacidade ENABLE ROW LEVEL SECURITY;
ALTER TABLE leads_demonstracao ENABLE ROW LEVEL SECURITY;
ALTER TABLE leads_alunos ENABLE ROW LEVEL SECURITY;
