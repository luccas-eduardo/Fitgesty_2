/*
  Performance: formatadores Intl únicos (saída idêntica), getMembers paginado
  (PostgREST corta em 1000 linhas) e último acesso por aluno sem janela fixa.
  O fetch global é simulado; nenhum Supabase real é acessado.
*/
process.env.SUPABASE_URL = 'http://supabase.simulado';
process.env.SUPABASE_KEY = 'chave-de-teste';
delete process.env.FITGESTY_LOCAL_DB;
process.env.APP_TZ = 'America/Sao_Paulo';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const core = require('../backend/db-core');
const { getMembers } = require('../backend/db-membros');
const { getFinanceiroResumo } = require('../backend/db-financeiro');
const { getEstatisticasCatraca } = require('../backend/db-presenca');

let tabelas;
let chamadas;

function parseUrl(url) {
  const u = new URL(url);
  return { tabela: u.pathname.split('/').pop(), p: u.searchParams };
}

beforeEach(() => {
  tabelas = {};
  chamadas = [];
  global.fetch = async (url) => {
    const { tabela, p } = parseUrl(url);
    chamadas.push({ tabela, query: p.toString() });
    let rows = tabelas[tabela] || [];
    const limit = Math.min(Number(p.get('limit') || 1000), 1000); // max-rows do PostgREST
    const offset = Number(p.get('offset') || 0);
    rows = rows.slice(offset, offset + limit);
    return { ok: true, status: 200, text: async () => JSON.stringify(rows) };
  };
});

// ── diaLocal: caracterização contra a implementação antiga ──
const diaLocalAntigo = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

test('diaLocal: saída idêntica à implementação antiga (feliz e virada de dia)', () => {
  for (const iso of ['2026-03-10T15:00:00Z', '2026-03-10T02:59:59Z', '2026-03-10T03:00:00Z', '2026-12-31T23:59:59Z', '2024-02-29T12:00:00.000Z']) {
    assert.equal(core.diaLocal(iso), diaLocalAntigo(iso), iso);
  }
});

test('diaLocal: data inválida mantém a saída antiga em vez de lançar', () => {
  assert.equal(core.diaLocal('lixo'), diaLocalAntigo('lixo'));
});

test('diaLocal: mil chamadas reutilizam o formatador (sem erro e resultado estável)', () => {
  const t0 = process.hrtime.bigint();
  let ultimo;
  for (let i = 0; i < 1000; i++) ultimo = core.diaLocal('2026-03-10T15:00:00Z');
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(ultimo, '2026-03-10');
  console.log(`# diaLocal: 1000 chamadas em ${ms.toFixed(2)} ms`);
});

// ── heatmap da catraca: mesma grade que o cálculo antigo ──
test('getEstatisticasCatraca: grade igual ao cálculo antigo com toLocaleString', async () => {
  const datas = ['2026-03-09T09:30:00Z', '2026-03-10T21:10:00Z', '2026-03-11T13:00:00Z', '2026-03-11T03:05:00Z'];
  tabelas.members = [{ id: 'a1', academy_id: 'ac', name: 'Ana', status: 'ATIVO' }];
  tabelas.acessos = datas.map((d, i) => ({ id: 10 - i, aluno_id: 'a1', aluno_nome: 'Ana', tipo: 'ENTRADA', data_hora: d }));
  const r = await getEstatisticasCatraca('ac');

  const dias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const faixas = [6, 8, 10, 12, 14, 16, 18, 20, 22];
  const esperado = {};
  for (const d of datas) {
    const l = new Date(new Date(d).toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour12: false }));
    let f = faixas[0];
    for (const x of faixas) if (l.getHours() >= x) f = x;
    const k = `${dias[l.getDay()]}-${String(f).padStart(2, '0')}h`;
    esperado[k] = (esperado[k] || 0) + 1;
  }
  assert.equal(r.totalAcessos, 4);
  const serial = JSON.stringify(r);
  for (const [k, v] of Object.entries(esperado)) assert.ok(serial.includes(`"${k}"`) || serial.includes(k), k + v);
});

// ── getMembers paginado ──
const gerar = (n) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, academy_id: 'ac', name: `Aluno ${i}`, status: 'ATIVO' }));

test('getMembers: traz todos os alunos além do corte de 1000 linhas', async () => {
  tabelas.members = gerar(2500);
  const r = await getMembers('ac');
  assert.equal(r.length, 2500);
  assert.equal(new Set(r.map(m => m.id)).size, 2500);
  assert.equal(chamadas.length, 3);
  assert.ok(chamadas.every(c => c.query.includes('limit=1000')));
});

test('getMembers: borda — exatamente 1000 linhas faz uma segunda consulta vazia; vazio devolve []', async () => {
  tabelas.members = gerar(1000);
  assert.equal((await getMembers('ac')).length, 1000);
  assert.equal(chamadas.length, 2);
  tabelas.members = [];
  assert.deepEqual(await getMembers('ac'), []);
});

test('getMembers: erro do banco numa página propaga', async () => {
  global.fetch = async () => ({ ok: false, status: 500, text: async () => JSON.stringify({ message: 'falhou' }) });
  await assert.rejects(() => getMembers('ac'), /falhou/);
});

// ── churn sem janela fixa ──
const dias = (n) => new Date(Date.now() - n * 86400000).toISOString();

test('churn: aluno ativo cujo último acesso está além das 2000 linhas mais recentes não vira silencioso', async () => {
  tabelas.members = [
    { id: 'raro', academy_id: 'ac', name: 'Raro', status: 'ATIVO', plan: 'Mensal', created_at: dias(300) },
    { id: 'fiel', academy_id: 'ac', name: 'Fiel', status: 'ATIVO', plan: 'Mensal', created_at: dias(300) }
  ];
  const acessos = [];
  for (let i = 0; i < 2500; i++) acessos.push({ id: 5000 - i, aluno_id: 'fiel', tipo: 'ENTRADA', data_hora: dias(0.001 * (i + 1)) });
  acessos.push({ id: 1, aluno_id: 'raro', tipo: 'ENTRADA', data_hora: dias(3) }); // fora das 2000 mais recentes
  tabelas.acessos = acessos;
  const r = await getFinanceiroResumo('ac');
  assert.equal(r.churnSilencioso, 0);
});

test('churn: aluno realmente sumido (acesso há 40 dias) e aluno sem acesso (cadastro antigo) contam', async () => {
  tabelas.members = [
    { id: 'sumido', academy_id: 'ac', name: 'S', status: 'ATIVO', plan: 'Mensal', created_at: dias(300) },
    { id: 'nunca', academy_id: 'ac', name: 'N', status: 'ATIVO', plan: 'Mensal', created_at: dias(100) },
    { id: 'novo', academy_id: 'ac', name: 'V', status: 'ATIVO', plan: 'Mensal', created_at: dias(2) }
  ];
  tabelas.acessos = [{ id: 1, aluno_id: 'sumido', tipo: 'ENTRADA', data_hora: dias(40) }];
  const r = await getFinanceiroResumo('ac');
  assert.equal(r.churnSilencioso, 2);
});

test('churn: para de paginar assim que todos os ativos têm acesso', async () => {
  tabelas.members = [{ id: 'fiel', academy_id: 'ac', name: 'F', status: 'ATIVO', plan: 'Mensal', created_at: dias(300) }];
  tabelas.acessos = Array.from({ length: 5000 }, (_, i) => ({ id: 9000 - i, aluno_id: 'fiel', tipo: 'ENTRADA', data_hora: dias(0.001 * (i + 1)) }));
  await getFinanceiroResumo('ac');
  assert.equal(chamadas.filter(c => c.tabela === 'acessos').length, 1);
});

test('churn: sem alunos ativos não consulta acessos', async () => {
  tabelas.members = [{ id: 'x', academy_id: 'ac', name: 'X', status: 'INATIVO', plan: 'Mensal', created_at: dias(300) }];
  await getFinanceiroResumo('ac');
  assert.equal(chamadas.filter(c => c.tabela === 'acessos').length, 0);
});
