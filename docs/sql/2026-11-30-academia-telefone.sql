-- Onda 10 (B8): telefone opcional do responsável pela academia
-- Execute no SQL Editor do Supabase antes do deploy.
ALTER TABLE academies ADD COLUMN IF NOT EXISTS owner_phone text;
