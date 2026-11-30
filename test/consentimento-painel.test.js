/*
  LGPD L3: o painel do dono grava a prova do consentimento de acessibilidade (quando e por quem).
  Cenários: feliz (grava), borda (atualizar sem o campo não apaga), erro (texto sem consentimento não grava).
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-consent-painel-com-mais-de-32-caracteres';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-cp-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const ACAD = 'acad-consent-painel';
const lerMembro = async (id) => db.sbFetch('members', { query: `id=eq.${encodeURIComponent(id)}&limit=1`, single: true });

test('criar aluno com acessibilidade e consentimento grava data e gestor', async () => {
  const m = await db.insertMemberWithLogin(ACAD, {
    name: 'Aluno Um', email: 'um-cp@teste.com', accessibilityNeeds: 'Cadeirante', accessibilityConsent: true
  }, 'gestor-1');
  const row = await lerMembro(m.id);
  assert.equal(row.accessibility_consent_by, 'gestor-1');
  assert.ok(!Number.isNaN(Date.parse(row.accessibility_consent_at)));
});

test('atualizar sem o campo de acessibilidade não apaga a prova gravada', async () => {
  const m = await db.insertMemberWithLogin(ACAD, {
    name: 'Aluno Dois', email: 'dois-cp@teste.com', accessibilityNeeds: 'Baixa visão', accessibilityConsent: true
  }, 'gestor-1');
  await db.updateMember(m.id, { name: 'Aluno Dois Editado' }, 'gestor-2');
  const row = await lerMembro(m.id);
  assert.equal(row.accessibility_consent_by, 'gestor-1');
  assert.ok(row.accessibility_consent_at);
});

test('atualizar com texto sem consentimento é recusado e não grava as colunas', async () => {
  const m = await db.insertMemberWithLogin(ACAD, { name: 'Aluno Três', email: 'tres-cp@teste.com' }, 'gestor-1');
  await assert.rejects(() => db.updateMember(m.id, { accessibilityNeeds: 'Surdez' }, 'gestor-1'));
  const row = await lerMembro(m.id);
  assert.ok(!row.accessibility_consent_at);
  assert.ok(!row.accessibility_consent_by);
});
