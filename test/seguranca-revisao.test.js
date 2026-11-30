/*
  Achados do review de segurança: hash fora da resposta, revalidação da academia,
  senha mínima, erro genérico e equalização de tempo no login.
  O módulo db é substituído por um banco simulado via require.cache.
*/
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const dbPath = require.resolve('../backend/db');
const fakeDb = {
  academias: new Map(),
  verificacoes: 0,
  upsertChamado: 0,
  consultas: 0,
  usuarios: [],
  falhaInsert: null,
  verifyPassword(pwd, hash) { fakeDb.verificacoes += 1; return hash === `h:${pwd}`; },
  hashPassword(p) { return `h:${p}`; },
  async getAcademyById(id) { fakeDb.consultas += 1; return fakeDb.academias.get(String(id)) || null; },
  async getUsersByEmail() { return fakeDb.usuarios; },
  async upsertAcademyAdmin({ academyId, name, email }) {
    fakeDb.upsertChamado += 1;
    return { id: 'u1', name, email, role: 'admin', academy_id: academyId, password_hash: 'salt:scryptsegredo', created_at: 'x' };
  },
  async insertEquipamento() { throw new Error('relation "equipamentos" column "nome_x" does not exist'); },
  async createAcademyWithAdmin() { throw new Error('insert on table "academies" violates constraint'); }
};
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };

const http = require('../backend/http-utils');
const superadmin = require('../backend/routes/superadmin-routes');
const gestao = require('../backend/routes/gestao-routes');
const publico = require('../backend/routes/public-routes');

beforeEach(() => {
  fakeDb.academias = new Map([['a1', { id: 'a1', name: 'Alfa', status: 'Ativa' }], ['a2', { id: 'a2', name: 'Beta', status: 'Suspensa' }]]);
  fakeDb.verificacoes = 0; fakeDb.upsertChamado = 0; fakeDb.consultas = 0; fakeDb.usuarios = [];
  http.clearAcademyStatusCache();
});

function chamar(handler, { method, pathname, body, session }) {
  const req = new EventEmitter();
  req.method = method; req.headers = {}; req.socket = { remoteAddress: '127.0.0.1' };
  const res = { status: null, payload: null, writeHead(s) { this.status = s; }, end(b) { this.payload = b ? JSON.parse(b) : null; } };
  const ctx = { req, res, pathname, method, session: session || { role: 'superadmin', userId: 'm' }, isDemo: false, searchParams: new URLSearchParams(), url: {} };
  const p = handler.handle(ctx);
  setImmediate(() => { if (body !== undefined) req.emit('data', JSON.stringify(body)); req.emit('end'); });
  return p.then(() => res);
}

const postAdmin = (body) => chamar(superadmin, { method: 'POST', pathname: '/api/superadmin/admins', body });

// ── 1. hash fora da resposta + academia inexistente ───────────────────────
test('admin criado: resposta sem password_hash e sem scrypt', async () => {
  const res = await postAdmin({ academyId: 'a1', name: 'Gi', email: 'gi@x.com', password: 'abcdef12' });
  assert.equal(res.status, 200);
  const texto = JSON.stringify(res.payload);
  assert.ok(!/password_hash|passwordHash|scrypt/i.test(texto), texto);
  assert.equal(res.payload.email, 'gi@x.com');
});

test('admin: academyId inexistente é recusado e nada é criado', async () => {
  const res = await postAdmin({ academyId: 'nao-existe', email: 'gi@x.com', password: 'abcdef12' });
  assert.equal(res.status, 404);
  assert.equal(fakeDb.upsertChamado, 0);
});

test('admin: campos ausentes retornam 400', async () => {
  const res = await postAdmin({ academyId: 'a1' });
  assert.equal(res.status, 400);
});

// ── 3. senha mínima ───────────────────────────────────────────────────────
test('senha do admin: 7 caracteres recusa, 8 aceita', async () => {
  const curta = await postAdmin({ academyId: 'a1', email: 'gi@x.com', password: '1234567' });
  assert.equal(curta.status, 400);
  assert.equal(fakeDb.upsertChamado, 0);
  const ok = await postAdmin({ academyId: 'a1', email: 'gi@x.com', password: '12345678' });
  assert.equal(ok.status, 200);
});

test('senha da nova academia: "x" recusada com 400', async () => {
  const res = await chamar(superadmin, {
    method: 'POST', pathname: '/api/superadmin/academies',
    body: { academyName: 'N', ownerName: 'O', ownerEmail: 'o@x.com', password: 'x', cidade: 'Recife', uf: 'PE' }
  });
  assert.equal(res.status, 400);
});

// ── 4. erro genérico ──────────────────────────────────────────────────────
test('erro de banco na criação de academia não vaza detalhe', async () => {
  const orig = console.error; console.error = () => {};
  try {
    const res = await chamar(superadmin, {
      method: 'POST', pathname: '/api/superadmin/academies',
      body: { academyName: 'N', ownerName: 'O', ownerEmail: 'o@x.com', password: 'abcdef12', cidade: 'Recife', uf: 'PE' }
    });
    assert.equal(res.status, 500);
    assert.ok(!/academies|constraint/.test(JSON.stringify(res.payload)));
    assert.equal(res.payload.error, 'Não foi possível concluir a operação.');
  } finally { console.error = orig; }
});

test('erro de banco em equipamento não vaza tabela nem coluna', async () => {
  const orig = console.error; console.error = () => {};
  try {
    const res = await chamar(gestao, {
      method: 'POST', pathname: '/api/equipamentos', body: { nome: 'x' },
      session: { role: 'admin', academyId: 'a1' }
    });
    assert.equal(res.status, 400);
    assert.ok(!/equipamentos|nome_x|relation|column/.test(JSON.stringify(res.payload)));
  } finally { console.error = orig; }
});

// ── 2. revalidação da academia ────────────────────────────────────────────
test('academia ativa passa e suspensa dá 403', async () => {
  assert.equal((await http.checkAcademyActive({ role: 'admin', academyId: 'a1' })).ok, true);
  const r = await http.checkAcademyActive({ role: 'admin', academyId: 'a2' });
  assert.equal(r.ok, false);
  assert.equal(r.status, 403);
  assert.equal(r.error, 'Academia suspensa');
});

test('cache curto: segunda consulta não vai ao banco e expira em 30 s', async () => {
  let agora = 1000;
  const opts = { now: () => agora };
  await http.checkAcademyActive({ role: 'admin', academyId: 'a1' }, opts);
  await http.checkAcademyActive({ role: 'admin', academyId: 'a1' }, opts);
  assert.equal(fakeDb.consultas, 1);
  agora += 30001;
  await http.checkAcademyActive({ role: 'admin', academyId: 'a1' }, opts);
  assert.equal(fakeDb.consultas, 2);
  // suspensão passa a valer após expirar o cache
  fakeDb.academias.get('a1').status = 'Suspensa';
  agora += 30001;
  assert.equal((await http.checkAcademyActive({ role: 'admin', academyId: 'a1' }, opts)).ok, false);
});

test('bordas: superadmin, demo e sessão sem academia não consultam o banco; academia removida é 403', async () => {
  assert.equal((await http.checkAcademyActive({ role: 'superadmin' })).ok, true);
  assert.equal((await http.checkAcademyActive({ role: 'admin', academyId: 'a2', isDemo: true })).ok, true);
  assert.equal((await http.checkAcademyActive({ role: 'admin', academyId: null })).ok, true);
  assert.equal(fakeDb.consultas, 0);
  assert.equal((await http.checkAcademyActive({ role: 'aluno', academyId: 'sumiu' })).ok, false);
});

// ── 5. equalização de tempo no login ──────────────────────────────────────
test('login com e-mail inexistente também executa verificação de senha', async () => {
  fakeDb.usuarios = [];
  const res = await chamar(publico, { method: 'POST', pathname: '/api/login', body: { email: 'fantasma@x.com', password: 'qualquer1' } });
  assert.equal(res.status, 401);
  assert.equal(fakeDb.verificacoes, 1);
});

test('login com e-mail existente e senha errada verifica e recusa; senha certa entra', async () => {
  fakeDb.usuarios = [{ id: 'u', name: 'N', email: 'e@x.com', role: 'admin', academyId: 'a1', passwordHash: 'h:certa123' }];
  const ruim = await chamar(publico, { method: 'POST', pathname: '/api/login', body: { email: 'e@x.com', password: 'errada12' } });
  assert.equal(ruim.status, 401);
  assert.equal(fakeDb.verificacoes, 1);
  const bom = await chamar(publico, { method: 'POST', pathname: '/api/login', body: { email: 'e2@x.com', password: 'certa123' } });
  assert.equal(bom.status, 200);
});
