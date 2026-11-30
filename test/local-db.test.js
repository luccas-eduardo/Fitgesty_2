/*
  Testes do banco local simulado (backend/local-db.js).
  Cada teste usa um arquivo JSON temporário próprio em os.tmpdir().
*/
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { localFetch } = require('../backend/local-db');

let dir;
let file;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-localdb-'));
  file = path.join(dir, 'db.json');
  process.env.FITGESTY_LOCAL_DB_PATH = file;
});

afterEach(() => {
  delete process.env.FITGESTY_LOCAL_DB_PATH;
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── CAMINHO FELIZ ─────────────────────────────────────────────────────────
test('POST insere e GET devolve a linha; persiste no arquivo', async () => {
  const criada = await localFetch('members', { method: 'POST', body: { id: 'm1', name: 'Ana', academy_id: 'a1' } });
  assert.ok(Array.isArray(criada));
  assert.equal(criada[0].name, 'Ana');

  const lista = await localFetch('members', { query: 'academy_id=eq.a1' });
  assert.equal(lista.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).members.length, 1);
});

test('POST com array insere várias linhas', async () => {
  const criadas = await localFetch('members', {
    method: 'POST',
    body: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]
  });
  assert.equal(criadas.length, 2);
  assert.equal((await localFetch('members')).length, 2);
});

test('single:true devolve um objeto em vez de array', async () => {
  const row = await localFetch('users', { method: 'POST', single: true, body: { id: 'u1', email: 'x@y.com' } });
  assert.equal(row.id, 'u1');
  const lido = await localFetch('users', { query: 'email=eq.x%40y.com&limit=1', single: true });
  assert.equal(lido.id, 'u1');
});

test('order desc/asc e limit', async () => {
  await localFetch('treinos', {
    method: 'POST',
    body: [
      { id: '1', data_hora: '2026-01-01', minutos: 10 },
      { id: '2', data_hora: '2026-03-01', minutos: 30 },
      { id: '3', data_hora: '2026-02-01', minutos: 20 }
    ]
  });
  const desc = await localFetch('treinos', { query: 'order=data_hora.desc&limit=2' });
  assert.deepEqual(desc.map(r => r.id), ['2', '3']);
  const asc = await localFetch('treinos', { query: 'order=data_hora.asc' });
  assert.deepEqual(asc.map(r => r.id), ['1', '3', '2']);
});

test('order com duas colunas aplica desempate', async () => {
  await localFetch('reservas_equipamentos', {
    method: 'POST',
    body: [
      { id: 'x', data_reserva: '2026-05-01', horario: '10:00' },
      { id: 'y', data_reserva: '2026-05-01', horario: '08:00' },
      { id: 'z', data_reserva: '2026-06-01', horario: '09:00' }
    ]
  });
  const r = await localFetch('reservas_equipamentos', { query: 'order=data_reserva.desc,horario.asc' });
  assert.deepEqual(r.map(x => x.id), ['z', 'y', 'x']);
});

test('PATCH faz merge nas linhas filtradas e DELETE devolve as removidas', async () => {
  await localFetch('tasks', { method: 'POST', body: [{ id: 't1', status: 'Pendente', title: 'A' }, { id: 't2', status: 'Pendente', title: 'B' }] });
  const patch = await localFetch('tasks', { method: 'PATCH', query: 'id=eq.t1', body: { status: 'Concluída' } });
  assert.equal(patch.length, 1);
  assert.equal(patch[0].status, 'Concluída');
  assert.equal(patch[0].title, 'A');
  const outra = await localFetch('tasks', { query: 'id=eq.t2', single: true });
  assert.equal(outra.status, 'Pendente');

  const removidas = await localFetch('tasks', { method: 'DELETE', query: 'id=eq.t1' });
  assert.equal(removidas.length, 1);
  assert.equal((await localFetch('tasks')).length, 1);
});

test('eq compara por string (valor numérico vindo da URL)', async () => {
  await localFetch('acessos', { method: 'POST', body: { id: 7, tipo: 'ENTRADA', pago: true } });
  assert.equal((await localFetch('acessos', { query: 'id=eq.7' })).length, 1);
  assert.equal((await localFetch('acessos', { query: 'pago=eq.true' })).length, 1);
  assert.equal((await localFetch('acessos', { query: 'tipo=eq.SAIDA' })).length, 0);
});

// ── BORDAS ────────────────────────────────────────────────────────────────
test('single sem resultado devolve null (como o 406 do PostgREST)', async () => {
  assert.equal(await localFetch('users', { query: 'id=eq.nada&limit=1', single: true }), null);
  await localFetch('users', { method: 'POST', body: { id: 'u1' } });
  assert.equal(await localFetch('users', { method: 'PATCH', query: 'id=eq.nada', single: true, body: { name: 'x' } }), null);
});

test('tabela inexistente se comporta como vazia', async () => {
  assert.deepEqual(await localFetch('nao_existe'), []);
  assert.equal(await localFetch('nao_existe', { query: 'id=eq.1', single: true }), null);
  assert.deepEqual(await localFetch('nao_existe', { method: 'DELETE', query: 'id=eq.1' }), []);
  const criada = await localFetch('nao_existe', { method: 'POST', body: { nome: 'ok' } });
  assert.equal(criada.length, 1);
});

test('ilike com curinga * e sem diferenciar maiúsculas', async () => {
  await localFetch('members', { method: 'POST', body: [
    { id: '1', name: 'Maria Silva', email: 'maria@x.com' },
    { id: '2', name: 'João', email: 'joao@x.com' }
  ] });
  assert.equal((await localFetch('members', { query: 'name=ilike.*SILVA*' })).length, 1);
  assert.equal((await localFetch('members', { query: 'name=ilike.maria*' })).length, 1);
  assert.equal((await localFetch('members', { query: 'name=ilike.silva' })).length, 0);
  assert.equal((await localFetch('members', { query: `email=ilike.${encodeURIComponent('MARIA@x.com')}` })).length, 1);
});

test('ilike trata caracteres especiais de regex como literais', async () => {
  await localFetch('members', { method: 'POST', body: [{ id: '1', email: 'a.b+c@x.com' }, { id: '2', email: 'axb+c@x.com' }] });
  const r = await localFetch('members', { query: `email=ilike.${encodeURIComponent('a.b+c@x.com')}` });
  assert.deepEqual(r.map(x => x.id), ['1']);
});

test('or=(...) casa qualquer condição, com valores codificados', async () => {
  await localFetch('members', { method: 'POST', body: [
    { id: '1', name: 'Maria', email: 'm@x.com' },
    { id: '2', name: 'Pedro', email: 'ana.silva@x.com' },
    { id: '3', name: 'Carlos', email: 'c@x.com' }
  ] });
  const q = encodeURIComponent('*silva*');
  const r = await localFetch('members', { query: `order=id.asc&or=(name.ilike.${q},email.ilike.${q})` });
  assert.deepEqual(r.map(x => x.id), ['2']);
  const q2 = encodeURIComponent('*a*');
  const r2 = await localFetch('members', { query: `or=(name.ilike.${q2},email.ilike.${q2})&order=id.asc` });
  assert.deepEqual(r2.map(x => x.id), ['1', '2', '3']);
});

test('id inteiro autoincremental por tabela quando a linha não tem id', async () => {
  const a = await localFetch('acessos', { method: 'POST', single: true, body: { tipo: 'ENTRADA' } });
  const b = await localFetch('acessos', { method: 'POST', single: true, body: { tipo: 'SAIDA' } });
  const outra = await localFetch('treinos', { method: 'POST', single: true, body: { tipo: 'x' } });
  assert.equal(a.id, 1);
  assert.equal(b.id, 2);
  assert.equal(outra.id, 1);
  const ordenado = await localFetch('acessos', { query: 'order=id.desc&limit=1', single: true });
  assert.equal(ordenado.tipo, 'SAIDA');
  // id não é reaproveitado depois de apagar a última linha
  await localFetch('acessos', { method: 'DELETE', query: 'id=eq.2' });
  const c = await localFetch('acessos', { method: 'POST', single: true, body: { tipo: 'ENTRADA' } });
  assert.equal(c.id, 3);
});

test('order numérico (id.desc) compara como número, não como texto', async () => {
  await localFetch('acessos', { method: 'POST', body: [{ id: 2 }, { id: 10 }, { id: 9 }] });
  const r = await localFetch('acessos', { query: 'order=id.desc' });
  assert.deepEqual(r.map(x => x.id), [10, 9, 2]);
});

test('dados devolvidos são cópias: mutar o retorno não altera o banco', async () => {
  await localFetch('users', { method: 'POST', body: { id: 'u1', name: 'A' } });
  const [u] = await localFetch('users');
  u.name = 'MUTADO';
  assert.equal((await localFetch('users', { query: 'id=eq.u1', single: true })).name, 'A');
});

test('escrita atômica não deixa arquivo temporário para trás', async () => {
  await localFetch('users', { method: 'POST', body: { id: 'u1' } });
  assert.deepEqual(fs.readdirSync(dir), ['db.json']);
});

// ── ERROS ─────────────────────────────────────────────────────────────────
test('JSON corrompido gera erro claro e não sobrescreve o arquivo', async () => {
  fs.writeFileSync(file, '{ isto não é json');
  await assert.rejects(() => localFetch('users'), /corrompid/i);
  await assert.rejects(() => localFetch('users', { method: 'POST', body: { id: '1' } }), /corrompid/i);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ isto não é json');
});

test('método inválido gera erro claro', async () => {
  await assert.rejects(() => localFetch('users', { method: 'PUT', body: {} }), (err) => {
    assert.match(err.message, /método/i);
    assert.equal(err.status, 405);
    return true;
  });
});

test('id duplicado no POST gera erro 409 (23505), como a chave primária', async () => {
  await localFetch('users', { method: 'POST', body: { id: 'u1' } });
  await assert.rejects(() => localFetch('users', { method: 'POST', body: { id: 'u1' } }), (err) => {
    assert.equal(err.status, 409);
    assert.equal(err.code, '23505');
    return true;
  });
});

test('operador PostgREST não suportado falha em vez de ignorar o filtro', async () => {
  await assert.rejects(() => localFetch('users', { query: 'id=gte.5' }), /operador/i);
  await assert.rejects(() => localFetch('users', { query: 'id=neq.5' }), /operador/i);
});

test('POST sem corpo válido gera erro 400', async () => {
  await assert.rejects(() => localFetch('users', { method: 'POST', body: null }), (err) => err.status === 400);
  await assert.rejects(() => localFetch('users', { method: 'POST', body: 'texto' }), (err) => err.status === 400);
});

test('PATCH sem corpo válido gera erro 400', async () => {
  await assert.rejects(() => localFetch('users', { method: 'PATCH', query: 'id=eq.1', body: null }), (err) => err.status === 400);
});
