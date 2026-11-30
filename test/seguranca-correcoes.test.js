/*
  Correções do review de segurança (S1 a S11): login mestre sem senha fixa, migração de hash legado,
  senha mínima única, WebAuthn x academia suspensa, aviso de TRUST_PROXY, rate limiter sem
  descartar chave bloqueada, suspensão imediata, data de vencimento e plano validados.
  Cada item tem cenário feliz, de borda e de erro.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-correcoes-seguranca-com-mais-de-32-caracteres';
delete process.env.SUPER_ADMIN_EMAIL;
delete process.env.SUPER_ADMIN_PASSWORD;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-seg-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const dbCore = require('../backend/db-core');
const security = require('../backend/security');
const { server, resetRateLimits, masterBootstrapAllowed } = require('../backend/server');

let ipSeq = 10;
const novoIp = () => `10.77.0.${++ipSeq}`;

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

after(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });
beforeEach(() => { resetRateLimits(); });

// ── S1: sem superadmin com senha fixa ─────────────────────────────────────
test('S1: sem SUPER_ADMIN_*, initDb não cria superadmin e mestre/mestre123 dá 401', async () => {
  await db.initDb();
  assert.equal(await db.getUserByEmail('mestre@fitgesty.com'), null);
  const r = await call('POST', '/api/login', { body: { email: 'mestre@fitgesty.com', password: 'mestre123' } });
  assert.equal(r.status, 401);
});

test('S1: masterBootstrapAllowed exige as duas variáveis em qualquer ambiente', () => {
  assert.equal(masterBootstrapAllowed({}), false);
  assert.equal(masterBootstrapAllowed({ NODE_ENV: 'development' }), false);
  assert.equal(masterBootstrapAllowed({ NODE_ENV: 'production' }), false);
  assert.equal(masterBootstrapAllowed({ SUPER_ADMIN_EMAIL: 'a@b.co' }), false);
  assert.equal(masterBootstrapAllowed({ SUPER_ADMIN_EMAIL: 'a@b.co', SUPER_ADMIN_PASSWORD: ' ' }), false);
  assert.equal(masterBootstrapAllowed({ SUPER_ADMIN_EMAIL: 'a@b.co', SUPER_ADMIN_PASSWORD: 'x1' }), true);
});

test('S1: com SUPER_ADMIN_* no ambiente, initDb cria o superadmin informado', async () => {
  process.env.SUPER_ADMIN_EMAIL = 'dono-seg@teste.com';
  process.env.SUPER_ADMIN_PASSWORD = 'dono-seg-12345';
  try {
    await db.initDb();
    const u = await db.getUserByEmail('dono-seg@teste.com');
    assert.equal(u.role, 'superadmin');
    assert.equal(await db.getUserByEmail('mestre@fitgesty.com'), null);
  } finally {
    delete process.env.SUPER_ADMIN_EMAIL;
    delete process.env.SUPER_ADMIN_PASSWORD;
  }
});

// ── S3: senha mínima única ────────────────────────────────────────────────
test('S3: uma só constante de senha mínima, usada por db e pelas rotas', async () => {
  assert.equal(typeof dbCore.SENHA_MIN, 'number');
  assert.equal(db.SENHA_MIN, dbCore.SENHA_MIN);
  const fonte = fs.readFileSync(path.join(__dirname, '..', 'backend', 'routes', 'superadmin-routes.js'), 'utf8');
  assert.doesNotMatch(fonte, /SENHA_MINIMA\s*=\s*\d/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'backend', 'db.js'), 'utf8'), /SENHA_MIN\s*=\s*\d/);
});

// ── S5: aviso de TRUST_PROXY ──────────────────────────────────────────────
test('S5: avisa em produção sem TRUST_PROXY; calado quando definido ou fora de produção', () => {
  const logs = [];
  const log = (m) => logs.push(m);
  assert.equal(security.warnTrustProxyAusente({ NODE_ENV: 'production' }, log), true);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /TRUST_PROXY/);
  assert.equal(security.warnTrustProxyAusente({ NODE_ENV: 'production', TRUST_PROXY: '1' }, log), false);
  assert.equal(security.warnTrustProxyAusente({ NODE_ENV: 'production', TRUST_PROXY: 'abc' }, log), true);
  assert.equal(security.warnTrustProxyAusente({ NODE_ENV: 'development' }, log), false);
  assert.equal(logs.length, 2);
});

// ── S7: rate limiter não descarta chave bloqueada ─────────────────────────
test('S7: chave bloqueada sobrevive ao teto; chave nova não evicta ninguém', () => {
  let t = 1000;
  const rl = security.createRateLimiter({ max: 2, windowMs: 60000, now: () => t, maxKeys: 3 });
  rl.record('bloq'); rl.record('bloq');
  rl.record('a');
  rl.record('b');
  assert.equal(rl.size(), 3);
  rl.record('c'); // cheio de chaves vivas: 'c' não é gravada; ninguém é descartado, nunca 'bloq'
  assert.equal(rl.peek('bloq').blocked, true);
  assert.equal(rl.size(), 3);
  rl.record('d');
  assert.equal(rl.peek('bloq').blocked, true);
  rl.reset();
});

test('S7: com todas as chaves bloqueadas, a nova chave não é gravada nem bloqueada (R1: sem DoS global)', () => {
  let t = 1000;
  const rl = security.createRateLimiter({ max: 1, windowMs: 60000, now: () => t, maxKeys: 2 });
  rl.record('x'); rl.record('y');
  assert.equal(rl.peek('x').blocked, true);
  assert.equal(rl.peek('y').blocked, true);
  assert.equal(rl.peek('novo').blocked, false, 'chave nova não é bloqueada: senão o mapa cheio vira DoS global');
  assert.equal(rl.record('novo'), 0);
  assert.equal(rl.size(), 2, 'mas também não burla o teto de memória');
  assert.equal(rl.peek('x').blocked, true);
  t += 61000; // expiram: volta ao normal
  assert.equal(rl.peek('novo').blocked, false);
  rl.record('novo');
  assert.equal(rl.size(), 1);
});

// ── Cenários com servidor e banco local ───────────────────────────────────
let tokenSuper, acad, tokenAluno, tokenDono;

before(async () => {
  process.env.SUPER_ADMIN_EMAIL = 'mestre-seg@teste.com';
  process.env.SUPER_ADMIN_PASSWORD = 'mestre-seg-12345';
  resetRateLimits();
  tokenSuper = (await call('POST', '/api/login', {
    body: { email: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD }
  })).body.token;
  acad = await db.createAcademyWithAdmin({
    academyName: 'Academia Seg', ownerName: 'Dono Seg', ownerEmail: 'dono-seg2@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  await db.insertMemberWithLogin(acad.id, {
    name: 'Aluno Seg', email: 'aluno-seg@teste.com', plan: 'Mensal', planEndDate: '2099-12-31', status: 'Ativo', password: 'senha123'
  });
  tokenDono = (await call('POST', '/api/login', { body: { email: 'dono-seg2@teste.com', password: 'senha123' } })).body.token;
  tokenAluno = (await call('POST', '/api/login', { body: { email: 'aluno-seg@teste.com', password: 'senha123' } })).body.token;
});

// ── S2: migração de hash legado ───────────────────────────────────────────
test('S2: hash legado (SHA-256 e texto puro) valida no login e é regravado em scrypt', async () => {
  assert.equal(dbCore.isLegacyHash('abc'), true);
  assert.equal(dbCore.isLegacyHash(dbCore.hashPassword('abc')), false);
  const casos = [
    ['leg-sha@teste.com', crypto.createHash('sha256').update('senha123').digest('hex')],
    ['leg-txt@teste.com', 'senha123']
  ];
  for (const [email, legado] of casos) {
    await db.insertMemberWithLogin(acad.id, { name: 'Legado', email, plan: 'Mensal', status: 'Ativo', password: 'senha123' });
    const u = await db.getUserByEmail(email);
    await db.sbFetch('users', { method: 'PATCH', query: `id=eq.${u.id}`, body: { password_hash: legado } });
    assert.equal((await db.getUserByEmail(email)).passwordHash, legado);

    const r1 = await call('POST', '/api/login', { body: { email, password: 'senha123' } });
    assert.equal(r1.status, 200, email);
    const depois = (await db.getUserByEmail(email)).passwordHash;
    assert.notEqual(depois, legado);
    assert.equal(dbCore.isLegacyHash(depois), false);
    assert.equal(db.verifyPassword('senha123', depois), true);
    // Já em scrypt: o formato legado em si não vale mais para esta conta.
    if (legado !== 'senha123') assert.equal(db.verifyPassword(legado, depois), false);
    const r2 = await call('POST', '/api/login', { body: { email, password: 'senha123' } });
    assert.equal(r2.status, 200);
  }
});

test('S2: senha errada com hash legado não migra nem entra', async () => {
  const email = 'leg-erro@teste.com';
  await db.insertMemberWithLogin(acad.id, { name: 'Legado', email, plan: 'Mensal', status: 'Ativo', password: 'senha123' });
  const u = await db.getUserByEmail(email);
  await db.sbFetch('users', { method: 'PATCH', query: `id=eq.${u.id}`, body: { password_hash: 'senha123' } });
  const r = await call('POST', '/api/login', { body: { email, password: 'errada-999' } });
  assert.equal(r.status, 401);
  assert.equal((await db.getUserByEmail(email)).passwordHash, 'senha123');
});

// ── S4: WebAuthn autenticado x academia suspensa ──────────────────────────
test('S4: aluno de academia suspensa recebe 403 nas rotas /api/webauthn autenticadas', async () => {
  const antes = await call('GET', '/api/webauthn/credenciais', { token: tokenAluno });
  assert.notEqual(antes.status, 403);
  await db.updateAcademyStatus(acad.id, 'Suspensa');
  require('../backend/http-utils').clearAcademyStatusCache();
  try {
    for (const [m, p] of [
      ['POST', '/api/webauthn/register-options'],
      ['POST', '/api/webauthn/register-verify'],
      ['GET', '/api/webauthn/credenciais'],
      ['DELETE', '/api/webauthn/credenciais/abc']
    ]) {
      const r = await call(m, p, { token: tokenAluno, body: m === 'POST' ? {} : undefined });
      assert.equal(r.status, 403, `${m} ${p}`);
    }
    // Sem token continua 401 (a checagem não inventa sessão).
    const sem = await call('GET', '/api/webauthn/credenciais');
    assert.equal(sem.status, 401);
  } finally {
    await db.updateAcademyStatus(acad.id, 'Ativa');
    require('../backend/http-utils').clearAcademyStatusCache();
  }
});

// ── S8: suspensão vale na hora ────────────────────────────────────────────
test('S8: suspender pela rota do superadmin recusa o acesso imediatamente (sem esperar o cache)', async () => {
  const ok = await call('GET', '/api/members', { token: tokenDono });
  assert.equal(ok.status, 200); // popula o cache da academia
  const sus = await call('PUT', `/api/superadmin/academies/${acad.id}`, { token: tokenSuper, body: { status: 'Suspensa' } });
  assert.equal(sus.status, 200);
  const bloqueado = await call('GET', '/api/members', { token: tokenDono });
  assert.equal(bloqueado.status, 403);
  const ativa = await call('PUT', `/api/superadmin/academies/${acad.id}`, { token: tokenSuper, body: { status: 'Ativa' } });
  assert.equal(ativa.status, 200);
  const volta = await call('GET', '/api/members', { token: tokenDono });
  assert.equal(volta.status, 200);
});

test('S8: status inválido continua 400', async () => {
  const r = await call('PUT', `/api/superadmin/academies/${acad.id}`, { token: tokenSuper, body: { status: 'Qualquer' } });
  assert.equal(r.status, 400);
});

// ── S9: data de vencimento ────────────────────────────────────────────────
test('S9: 2026-02-31 recusado, 2026-02-28 aceito, vazio aceito', async () => {
  const mk = (email, planEndDate) => call('POST', '/api/members', {
    token: tokenDono, body: { name: 'Data Teste', email, plan: 'Mensal', planEndDate, password: 'senha123' }
  });
  assert.equal((await mk('d1@teste.com', '2026-02-31')).status, 400);
  assert.equal((await mk('d2@teste.com', '2026-13-01')).status, 400);
  assert.equal((await mk('d3@teste.com', '2026-02-28')).status, 201);
  assert.equal((await mk('d4@teste.com', '')).status, 201);
  assert.equal((await mk('d5@teste.com', '2028-02-29')).status, 201);
  assert.equal((await mk('d6@teste.com', '2027-02-29')).status, 400);
});

// ── S11: plano da academia ────────────────────────────────────────────────
test('S11: POST de academia recusa plano inválido (400) e aceita plano da lista', async () => {
  const base = { academyName: 'Plano X', ownerName: 'Dono', password: 'senha123', cidade: 'Campo Grande', uf: 'MS' };
  const ruim = await call('POST', '/api/superadmin/academies', { token: tokenSuper, body: { ...base, ownerEmail: 'plano-ruim@teste.com', plan: 'Ouro' } });
  assert.equal(ruim.status, 400);
  assert.equal(await db.getUserByEmail('plano-ruim@teste.com'), null);
  const ok = await call('POST', '/api/superadmin/academies', { token: tokenSuper, body: { ...base, ownerEmail: 'plano-ok@teste.com', plan: 'Starter' } });
  assert.equal(ok.status, 201);
  const semPlano = await call('POST', '/api/superadmin/academies', { token: tokenSuper, body: { ...base, ownerEmail: 'plano-sem@teste.com' } });
  assert.equal(semPlano.status, 201);
});

// ── S12: login sem vazar existência nem detalhe do banco ──────────────────
test('S12: e-mail inexistente e senha errada dão a mesma resposta; erro do banco não vaza', async () => {
  const a = await call('POST', '/api/login', { body: { email: 'nao-existe@teste.com', password: 'qualquer1' } });
  const b = await call('POST', '/api/login', { body: { email: 'aluno-seg@teste.com', password: 'qualquer1' } });
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.deepEqual(a.body, b.body);
});
