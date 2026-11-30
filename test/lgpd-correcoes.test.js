/*
  LGPD (review a3e8b9c): exclusão de fichas e tarefas, prova de consentimento,
  retenção de 12 meses, migrations (RLS e DDL de fichas) e paginação paralela do último acesso.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-lgpd-corr-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const RAIZ = path.join(__dirname, '..');
const lerSql = (nome) => fs.readFileSync(path.join(RAIZ, 'docs', 'sql', nome), 'utf8');
const lgpd = require('../backend/db-lgpd');
const { sbFetch } = require('../backend/db-core');
const fin = require('../backend/db-financeiro');

const gravarDb = (obj) => fs.writeFileSync(process.env.FITGESTY_LOCAL_DB_PATH, JSON.stringify(obj));
const lerDb = () => JSON.parse(fs.readFileSync(process.env.FITGESTY_LOCAL_DB_PATH, 'utf8'));

// ── L1: fichas_treino ────────────────────────────────────────────────────
test('L1 feliz: deleteMember apaga a ficha do aluno e preserva a de outro', async () => {
  gravarDb({
    members: [{ id: 'm1', academy_id: 'a1' }, { id: 'm2', academy_id: 'a1' }],
    users: [], treinos: [], acessos: [],
    fichas_treino: [{ aluno_id: 'm1', academy_id: 'a1' }, { aluno_id: 'm2', academy_id: 'a1' }]
  });
  await lgpd.deleteMember('m1');
  assert.deepEqual(lerDb().fichas_treino.map(f => f.aluno_id), ['m2']);
});

test('L1 borda: deleteMember sem ficha nem tabela de fichas não falha', async () => {
  gravarDb({ members: [{ id: 'm1', academy_id: 'a1' }], users: [] });
  await lgpd.deleteMember('m1');
  assert.equal(lerDb().members.length, 0);
});

test('L1 erro: falha real ao apagar a ficha não é engolida', async () => {
  gravarDb({ members: [{ id: 'm1' }], users: [] });
  const original = require('../backend/db-core').sbFetch;
  assert.equal(typeof original, 'function');
  await assert.rejects(() => lgpd.apagarPorFiltro('fichas_treino', 'x=in.(1)'), /não suportado|Operador/i);
});

// ── L1/L4: deleteAcademy ─────────────────────────────────────────────────
test('L1+L4 feliz: deleteAcademy apaga fichas e tarefas da academia e preserva as de outra', async () => {
  gravarDb({
    academies: [{ id: 'a1' }, { id: 'a2' }],
    users: [], members: [{ id: 'm1', academy_id: 'a1' }, { id: 'm9', academy_id: 'a2' }],
    announcements: [],
    fichas_treino: [{ aluno_id: 'm1', academy_id: 'a1' }, { aluno_id: 'm9', academy_id: 'a2' }],
    tasks: [{ id: 't1', academy_id: 'a1', responsible: 'Ana' }, { id: 't2', academy_id: 'a2', responsible: 'Bia' }]
  });
  await lgpd.deleteAcademy('a1');
  const db = lerDb();
  assert.deepEqual(db.fichas_treino.map(f => f.academy_id), ['a2']);
  assert.deepEqual(db.tasks.map(t => t.id), ['t2']);
});

test('L4 borda: deleteAcademy sem tabela tasks nem fichas conclui', async () => {
  gravarDb({ academies: [{ id: 'a1' }], users: [], members: [], announcements: [] });
  const r = await lgpd.deleteAcademy('a1');
  assert.deepEqual(r, { id: 'a1' });
  assert.equal(lerDb().academies.length, 0);
});

test('L4 erro: id inválido de academia não derruba (uuid inválido tratado)', async () => {
  gravarDb({ academies: [], users: [], members: [], announcements: [] });
  assert.equal(await lgpd.deleteAcademy('qualquer'), null); // nada apagado: a rota responde 404
});

// ── L2/L3: campos de consentimento ───────────────────────────────────────
test('L2 feliz: acessibilidade com consentimento grava data ISO e id de quem gravou', () => {
  const agora = new Date('2026-11-30T12:00:00.000Z');
  const c = lgpd.montarCamposConsentimento(
    { accessibilityNeeds: 'Cadeirante', accessibilityConsent: true }, 'user-1', agora);
  assert.deepEqual(c, {
    accessibility_consent_at: '2026-11-30T12:00:00.000Z',
    accessibility_consent_by: 'user-1'
  });
});

test('L2 vazio: campo esvaziado limpa as duas colunas', () => {
  for (const v of ['', '   ', undefined, null, 'Nenhuma informada']) {
    assert.deepEqual(lgpd.montarCamposConsentimento({ accessibilityNeeds: v, accessibilityConsent: true }, 'u'), {
      accessibility_consent_at: null, accessibility_consent_by: null
    });
  }
});

test('L2 borda: texto sem consentimento não grava nada', () => {
  assert.deepEqual(lgpd.montarCamposConsentimento({ accessibilityNeeds: 'Surdez' }, 'u'), {});
  assert.deepEqual(lgpd.montarCamposConsentimento({ accessibilityNeeds: 'Surdez', accessibilityConsent: 'true' }, 'u'), {});
});

test('L2 erro: consentimento sem id de quem gravou lança', () => {
  assert.throws(() => lgpd.montarCamposConsentimento({ accessibilityNeeds: 'X', accessibilityConsent: true }, ''), /quem gravou/i);
});

test('L2 integração: updatePerfilAluno grava e limpa o consentimento no banco', async () => {
  gravarDb({
    members: [{ id: 'm1', academy_id: 'a1', name: 'Ana Souza', phone: '11999990000', accessibility_needs: 'Nenhuma informada' }],
    users: [{ id: 'u1', member_id: 'm1', academy_id: 'a1' }], financeiro_config: []
  });
  await fin.updatePerfilAluno('a1', 'm1', {
    name: 'Ana Souza', phone: '11999990000', accessibilityNeeds: 'Baixa visão', accessibilityConsent: true
  });
  let m = lerDb().members[0];
  assert.equal(m.accessibility_needs, 'Baixa visão');
  assert.equal(m.accessibility_consent_by, 'm1');
  assert.ok(!Number.isNaN(Date.parse(m.accessibility_consent_at)));
  await fin.updatePerfilAluno('a1', 'm1', { name: 'Ana Souza', phone: '11999990000', accessibilityNeeds: '' });
  m = lerDb().members[0];
  assert.equal(m.accessibility_consent_at, null);
  assert.equal(m.accessibility_consent_by, null);
});

test('L2 migration: ALTER TABLE members com as duas colunas', () => {
  const sql = lerSql('2026-11-30-consentimento-acessibilidade.sql');
  assert.match(sql, /ALTER TABLE members/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS accessibility_consent_at timestamptz/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS accessibility_consent_by text/i);
});

// ── L5: retenção ─────────────────────────────────────────────────────────
const AGORA = new Date('2026-11-30T00:00:00.000Z');

test('L5 feliz: seleciona só finalizados com mais de 12 meses', () => {
  const regs = [
    { id: 1, status: 'concluido', criado_em: '2025-10-01T00:00:00Z' },
    { id: 2, status: 'descartado', criado_em: '2025-01-01T00:00:00Z' },
    { id: 3, status: 'aberto', criado_em: '2024-01-01T00:00:00Z' },
    { id: 4, status: 'concluido', criado_em: '2026-06-01T00:00:00Z' }
  ];
  assert.deepEqual(lgpd.selecionarExpirados(regs, AGORA).map(r => r.id), [1, 2]);
});

test('L5 borda: exatamente 12 meses não expira; 1 ms a mais expira; data inválida é preservada', () => {
  const exato = '2025-11-30T00:00:00.000Z';
  const antes = '2025-11-29T23:59:59.999Z';
  const regs = [
    { id: 'exato', status: 'concluido', criado_em: exato },
    { id: 'antes', status: 'concluido', criado_em: antes },
    { id: 'ruim', status: 'concluido', criado_em: 'lixo' },
    { id: 'sem', status: 'concluido' }
  ];
  assert.deepEqual(lgpd.selecionarExpirados(regs, AGORA).map(r => r.id), ['antes']);
});

test('L5 erro: sem configuração do banco a execução recusa', () => {
  assert.throws(() => lgpd.exigirConfiguracao({}), /SUPABASE_URL/);
  assert.throws(() => lgpd.exigirConfiguracao({ SUPABASE_URL: 'https://x' }), /SUPABASE_KEY/);
  assert.doesNotThrow(() => lgpd.exigirConfiguracao({ SUPABASE_URL: 'u', SUPABASE_KEY: 'k' }));
  assert.doesNotThrow(() => lgpd.exigirConfiguracao({ FITGESTY_LOCAL_DB: '1' }));
});

test('L5 integração: sem executar só conta; com executar apaga', async () => {
  gravarDb({
    leads_demonstracao: [
      { id: 'l1', status: 'descartado', criado_em: '2024-01-01T00:00:00Z' },
      { id: 'l2', status: 'novo', criado_em: '2024-01-01T00:00:00Z' }
    ],
    pedidos_privacidade: [
      { id: 'p1', status: 'concluido', criado_em: '2024-01-01T00:00:00Z' },
      { id: 'p2', status: 'concluido', criado_em: '2026-11-01T00:00:00Z' }
    ]
  });
  const seco = await lgpd.purgarRetencao({ executar: false, agora: AGORA });
  assert.deepEqual(seco, { executado: false, leads: 1, pedidos: 1 });
  assert.equal(lerDb().leads_demonstracao.length, 2);
  const real = await lgpd.purgarRetencao({ executar: true, agora: AGORA });
  assert.deepEqual(real, { executado: true, leads: 1, pedidos: 1 });
  assert.deepEqual(lerDb().leads_demonstracao.map(l => l.id), ['l2']);
  assert.deepEqual(lerDb().pedidos_privacidade.map(l => l.id), ['p2']);
});

test('L5 script: existe e exige --executar', () => {
  const src = fs.readFileSync(path.join(RAIZ, 'scripts', 'purgar-retencao.js'), 'utf8');
  assert.match(src, /--executar/);
  assert.match(src, /purgarRetencao/);
});

// ── L6 / L7: migrations ──────────────────────────────────────────────────
test('L6 RLS: arquivo ativa RLS nas tabelas de pedidos e leads', () => {
  const sql = lerSql('2026-11-30-rls-pedidos-e-leads.sql');
  assert.match(sql, /ALTER TABLE pedidos_privacidade ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /ALTER TABLE leads_demonstracao ENABLE ROW LEVEL SECURITY/i);
});

test('L7 DDL: fichas_treino com FKs em cascata e colunas usadas pelo código', () => {
  const sql = lerSql('2026-11-30-fichas-treino.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS fichas_treino/i);
  assert.equal((sql.match(/ON DELETE CASCADE/gi) || []).length, 2);
  for (const col of ['aluno_id', 'academy_id', 'dados', 'ativa', 'updated_at']) assert.match(sql, new RegExp(col));
});

// ── P1: paginação paralela ───────────────────────────────────────────────
function historico(total, nAlunos) {
  // mais recente primeiro; aluno i aparece cada nAlunos linhas
  return Array.from({ length: total }, (_, i) => ({
    aluno_id: `al${i % nAlunos}`, data_hora: `2026-01-01T00:00:${String(i).padStart(6, '0')}`
  }));
}
function fetcherDe(linhas, log) {
  return async (_t, { query }) => {
    const lim = Number(/limit=(\d+)/.exec(query)[1]);
    const off = Number(/offset=(\d+)/.exec(query)[1]);
    log.push(off / lim);
    return linhas.slice(off, off + lim);
  };
}
async function serial(linhas, ids) {
  const ultimo = new Map(); const faltam = new Set(ids);
  for (let p = 0; p < 50 && faltam.size; p++) {
    const rows = linhas.slice(p * 1000, p * 1000 + 1000);
    for (const a of rows) if (!ultimo.has(a.aluno_id)) { ultimo.set(a.aluno_id, a.data_hora); faltam.delete(a.aluno_id); }
    if (rows.length < 1000) break;
  }
  return ultimo;
}

test('P1 feliz: resultado idêntico ao serial, em lotes paralelos', async () => {
  const linhas = historico(7300, 40);
  const ids = ['al0', 'al39', 'ghost'];
  const log = [];
  const r = await fin.ultimoAcessoDosAtivos('a1', ids, { fetcher: fetcherDe(linhas, log), local: false });
  assert.deepEqual([...r], [...await serial(linhas, ids)]);
  assert.ok(log.length <= 10); // 2 lotes de 5 no máximo (histórico acaba na página 7)
});

test('P1 borda: todos achados na 1ª página param após um lote; teto de 50 páginas', async () => {
  const log = [];
  await fin.ultimoAcessoDosAtivos('a1', ['al0'], { fetcher: fetcherDe(historico(3000, 5), log), local: false });
  assert.ok(log.length <= 5);
  const log2 = [];
  const cheio = async (_t, { query }) => { log2.push(query); return Array.from({ length: 1000 }, () => ({ aluno_id: 'x', data_hora: 'd' })); };
  await fin.ultimoAcessoDosAtivos('a1', ['inexistente'], { fetcher: cheio, local: false });
  assert.equal(log2.length, 50);
});

test('P1 erro: falha em uma página propaga e lista vazia não consulta', async () => {
  const falha = async () => { throw new Error('rede'); };
  await assert.rejects(() => fin.ultimoAcessoDosAtivos('a1', ['x'], { fetcher: falha, local: false }), /rede/);
  let chamou = false;
  const r = await fin.ultimoAcessoDosAtivos('a1', [], { fetcher: async () => { chamou = true; return []; }, local: false });
  assert.equal(r.size, 0);
  assert.equal(chamou, false);
});

void sbFetch;
