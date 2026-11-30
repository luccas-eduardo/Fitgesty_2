/*
  Rodada 3 de dados/segurança (D1 a D6): oráculo de e-mail, senha mínima de 8, filtro de tenant em
  avisos/tarefas, log sem console.log, textos LGPD e RLS de leads. Cada item: feliz, borda e erro.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-dados-r3-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-r3@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-r3-12345';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-r3-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const dbCore = require('../backend/db-core');
const crud = require('../backend/routes/crud-routes');
const { server, resetRateLimits } = require('../backend/server');

const RAIZ = path.join(__dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

let ipSeq = 10;
const novoIp = () => `10.99.0.${++ipSeq}`;

function call(method, url, { token, body, ip = novoIp() } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = Readable.from(payload ? [Buffer.from(payload)] : []);
    req.method = method;
    req.url = url;
    req.socket = { remoteAddress: ip };
    req.headers = { host: 'localhost:3000', 'content-type': 'application/json' };
    if (token) req.headers.authorization = `Bearer ${token}`;
    const res = {
      req,
      _headers: {},
      setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
      getHeader(k) { return this._headers[k.toLowerCase()]; },
      writeHead(status, h = {}) {
        this.status = status;
        for (const [k, v] of Object.entries(h)) this._headers[k.toLowerCase()] = v;
      },
      end(data) {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch { /* não-JSON */ }
        resolve({ status: this.status, headers: this._headers, body: parsed });
      }
    };
    server.emit('request', req, res);
    setTimeout(() => reject(new Error(`timeout ${method} ${url}`)), 5000).unref();
  });
}
const login = (email, password) => call('POST', '/api/login', { body: { email, password } });
const novaAcademia = (nome, email, password = 'senha1234') => db.createAcademyWithAdmin({
  academyName: nome, ownerName: `Dono ${nome}`, ownerEmail: email, password, plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
});

let acadA, acadB, tokenA, membroA1, membroA2;

before(async () => {
  await db.initDb();
  resetRateLimits();
  acadA = await novaAcademia('Academia R3 A', 'dono-r3a@teste.com');
  acadB = await novaAcademia('Academia R3 B', 'dono-r3b@teste.com');
  await db.insertMemberWithLogin(acadB.id, {
    name: 'Aluno B', email: 'aluno-b-r3@teste.com', plan: 'Mensal', planEndDate: '2099-12-31', status: 'Ativo', password: 'senha1234'
  });
  membroA1 = await db.insertMemberWithLogin(acadA.id, {
    name: 'Aluno A1', email: 'a1-r3@teste.com', plan: 'Mensal', planEndDate: '2099-12-31', status: 'Ativo', password: 'senha1234'
  });
  membroA2 = await db.insertMemberWithLogin(acadA.id, {
    name: 'Aluno A2', email: 'a2-r3@teste.com', plan: 'Mensal', planEndDate: '2099-12-31', status: 'Ativo', password: 'senha1234'
  });
  tokenA = (await login('dono-r3a@teste.com', 'senha1234')).body.token;
});
after(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });
beforeEach(() => { resetRateLimits(); crud.resetLimiteTrocaEmail(); });

const putEmail = (id, email, token = tokenA) => call('PUT', `/api/members/${id}`, { token, body: { email } });

// ── D1: oráculo de e-mail ─────────────────────────────────────────────────
test('D1 feliz: e-mail livre é trocado (200)', async () => {
  const r = await putEmail(membroA2.id, 'a2-novo-r3@teste.com');
  assert.equal(r.status, 200);
  const volta = await putEmail(membroA2.id, 'a2-r3@teste.com');
  assert.equal(volta.status, 200);
});

test('D1 borda: conflito na própria academia e em outra devolve a mesma mensagem', async () => {
  const propria = await putEmail(membroA1.id, 'a2-r3@teste.com');
  const outra = await putEmail(membroA1.id, 'aluno-b-r3@teste.com');
  assert.equal(propria.status, 409);
  assert.equal(outra.status, 409);
  assert.equal(propria.body.error, 'Este e-mail não pode ser usado. Escolha outro.');
  assert.equal(outra.body.error, propria.body.error);
});

test('D1 erro: a 11ª troca de e-mail do mesmo admin na janela recebe 429; repetir o mesmo e-mail não conta', async () => {
  for (let i = 0; i < 3; i++) assert.equal((await putEmail(membroA1.id, 'a1-r3@teste.com')).status, 200);
  for (let i = 0; i < 10; i++) {
    const r = await putEmail(membroA1.id, `a1-troca-${i}-r3@teste.com`);
    assert.equal(r.status, 200, `troca ${i + 1}`);
  }
  const bloqueada = await putEmail(membroA1.id, 'a1-troca-x-r3@teste.com');
  assert.equal(bloqueada.status, 429);
  assert.ok(bloqueada.headers['retry-after']);
  // outro admin não é afetado
  const tokenB = (await login('dono-r3b@teste.com', 'senha1234')).body.token;
  const membrosB = await call('GET', '/api/members', { token: tokenB });
  assert.equal((await putEmail(membrosB.body[0].id, 'aluno-b2-r3@teste.com', tokenB)).status, 200);
});

// ── D2: senha mínima de 8 ─────────────────────────────────────────────────
test('D2 feliz: SENHA_MIN é 8 e 8 caracteres são aceitos em cadastro de aluno e academia', async () => {
  assert.equal(dbCore.SENHA_MIN, 8);
  const m = await db.insertMemberWithLogin(acadA.id, { name: 'Oito', email: 'oito-r3@teste.com', plan: 'Mensal', status: 'Ativo', password: '12345678' });
  assert.ok(m.id);
  assert.ok(await novaAcademia('Academia Oito', 'oito-acad-r3@teste.com', '12345678'));
});

test('D2 borda: 7 caracteres são recusados em cadastro, troca de senha e criação de academia', async () => {
  await assert.rejects(db.insertMemberWithLogin(acadA.id, { name: 'Sete', email: 'sete-r3@teste.com', plan: 'Mensal', status: 'Ativo', password: '1234567' }), /mínimo 8/);
  const troca = await call('PUT', `/api/members/${membroA2.id}`, { token: tokenA, body: { password: '1234567' } });
  assert.equal(troca.status, 400);
  const mestre = (await login('mestre-r3@teste.com', 'mestre-r3-12345')).body.token;
  const corpo = { academyName: 'Academia Sete', ownerName: 'Dono Sete', ownerEmail: 'sete-acad-r3@teste.com', ownerPhone: '67999990000', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS' };
  const curta = await call('POST', '/api/superadmin/academies', { token: mestre, body: { ...corpo, password: '1234567' } });
  assert.equal(curta.status, 400);
  assert.match(curta.body.error, /8 caracteres/);
  const ok = await call('POST', '/api/superadmin/academies', { token: mestre, body: { ...corpo, password: '12345678' } });
  assert.equal(ok.status, 201);
  const rota = await call('PUT', `/api/members/${membroA2.id}`, { token: tokenA, body: { password: '12345678' } });
  assert.equal(rota.status, 200);
});

test('D2 erro: usuário com senha antiga de 6 caracteres ainda entra; senha errada continua recusada', async () => {
  await db.sbFetch('users', {
    method: 'POST',
    body: {
      id: crypto.randomUUID(), name: 'Antigo', email: 'antigo-r3@teste.com', role: 'funcionario',
      academy_id: acadA.id, password_hash: dbCore.hashPassword('abc123'), created_at: new Date().toISOString()
    }
  });
  assert.equal((await login('antigo-r3@teste.com', 'abc123')).status, 200);
  assert.equal((await login('antigo-r3@teste.com', 'abc124')).status, 401);
});

test('D2 seed e dev:local usam senhas de 8+ caracteres', () => {
  const seed = ler('scripts/seed-local.js');
  for (const m of seed.matchAll(/senha:\s*'([^']+)'/g)) assert.ok(m[1].length >= 8, m[1]);
  assert.doesNotMatch(seed, /'12345'/);
  const m = ler('package.json').match(/SUPER_ADMIN_PASSWORD=(\S+)/);
  assert.ok(m && m[1].length >= 8);
  assert.doesNotMatch(ler('README.md'), /\b123456\b/);
});

// ── D3: tenant obrigatório em avisos e tarefas ────────────────────────────
test('D3 feliz: avisos e tarefas da academia voltam só os dela', async () => {
  await db.insertAnnouncement(acadA.id, { title: 'Aviso A', message: 'x' });
  await db.insertAnnouncement(acadB.id, { title: 'Aviso B', message: 'y' });
  const a = await db.getAnnouncements(acadA.id);
  assert.ok(a.length >= 1 && a.every((x) => x.title !== 'Aviso B'));
});

test('D3 borda: academyId falsy devolve lista vazia, sem vazar outras academias', async () => {
  await db.insertAnnouncement(acadB.id, { title: 'Aviso B2', message: 'y' });
  await db.insertTask(acadB.id, { title: 'Tarefa B' });
  await db.insertEquipamento(acadB.id, { name: 'Supino B' });
  for (const v of [undefined, null, '', 0]) {
    assert.deepEqual(await db.getAnnouncements(v), []);
    assert.deepEqual(await db.getTasks(v), []);
    assert.deepEqual(await db.getMembers(v), []);
    assert.deepEqual(await db.getEquipamentos(v), []);
    assert.deepEqual(await db.getTreinosAcademia(v), []);
  }
});

test('D3 erro: academia sem registros devolve lista vazia, não as de outra', async () => {
  const c = await novaAcademia('Academia C', 'dono-r3c@teste.com');
  assert.deepEqual(await db.getAnnouncements(c.id), []);
  assert.deepEqual(await db.getTasks(c.id), []);
});

// ── D4: sem console.log em db.js ──────────────────────────────────────────
test('D4: db.js não usa console.log (só warn/error) e a inicialização do mestre não loga dado pessoal', () => {
  const fonte = ler('backend/db.js');
  assert.doesNotMatch(fonte, /console\.log\(/);
  assert.match(fonte, /console\.(warn|error)\(/);
  assert.doesNotMatch(fonte, /console\.(log|warn|error)\([^)]*(masterEmail|masterPass)/);
});

// ── D5: LGPD (ADR, RLS e rótulo) ──────────────────────────────────────────
test('D5 feliz: SQL de RLS cobre leads_alunos além de pedidos e leads de donos', () => {
  const sql = ler('docs/sql/2026-11-30-rls-pedidos-e-leads.sql');
  for (const t of ['pedidos_privacidade', 'leads_demonstracao', 'leads_alunos']) {
    assert.match(sql, new RegExp(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`));
  }
});

test('D5 borda: ADR-014 registra o script de purga sem apagar a decisão original', () => {
  const adr = ler('docs/adr/ADR-014-contato-e-retencao-lgpd.md');
  assert.match(adr, /scripts\/purgar-retencao\.js/);
  assert.match(adr, /Rotina manual até existir automação/);
  assert.ok(fs.existsSync(path.join(RAIZ, 'scripts/purgar-retencao.js')));
});

test('D5 erro: o painel do gestor não fala na primeira pessoa do aluno', () => {
  const admin = ler('frontend/public/admin.html');
  const trecho = admin.slice(admin.indexOf('id="memAccessConsent"'), admin.indexOf('id="memAccessConsent"') + 200);
  assert.match(trecho, /O aluno autorizou o uso desta informação para adaptar o treino/);
  assert.doesNotMatch(trecho, /meu treino/);
  const editar = ler('frontend/public/admin-aluno-editar.js');
  assert.match(editar, /O aluno autorizou o uso desta informação para adaptar o treino/);
  assert.doesNotMatch(editar, /meu treino/);
  assert.match(ler('frontend/public/aluno.html'), /Autorizo o uso desta informação para adaptar meu treino/);
});

test('D1-POST: POST /api/members devolve 409 uniforme em conflito próprio ou cross-tenant e limita sondagem', async () => {
  const propria = await call('POST', '/api/members', { token: tokenA, body: { name: 'Dup A', email: 'a2-r3@teste.com', password: 'senha1234' } });
  const outra = await call('POST', '/api/members', { token: tokenA, body: { name: 'Dup B', email: 'aluno-b2-r3@teste.com', password: 'senha1234' } });
  assert.equal(propria.status, 409);
  assert.equal(outra.status, 409);
  assert.equal(propria.body.error, outra.body.error);
  assert.equal(propria.body.error, 'Este e-mail não pode ser usado. Escolha outro.');
  for (let i = 0; i < 28; i += 1) {
    const r = await call('POST', '/api/members', { token: tokenA, body: { name: `Sonda ${i}`, email: 'aluno-b2-r3@teste.com', password: 'senha1234' } });
    assert.equal(r.status, 409);
  }
  const bloq = await call('POST', '/api/members', { token: tokenA, body: { name: 'Sonda 31', email: 'aluno-b2-r3@teste.com', password: 'senha1234' } });
  assert.equal(bloq.status, 429);
  assert.ok(Number(bloq.headers['retry-after']) >= 1);
});

// ── D6: status de pedidos de privacidade ──────────────────────────────────
test('D6: a tela e a rota do superadmin oferecem só aberto/em_analise/concluido (descartado é inalcançável)', () => {
  const { PRIVACIDADE_STATUS } = require('../backend/privacidade-validation');
  assert.deepEqual(PRIVACIDADE_STATUS, ['aberto', 'em_analise', 'concluido']);
  assert.doesNotMatch(ler('frontend/public/superadmin-page.js'), /ROTULOS_PRIV_STATUS\s*=\s*\{[^}]*descartado/);
});
