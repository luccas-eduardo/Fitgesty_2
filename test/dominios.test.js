/*
  Suíte de domínio (Onda 9): casos que vinham das suítes legadas e continuam valendo,
  reescritos contra o sistema atual. Executa in-process com banco local temporário.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-dominios-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-dom@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-dom-12345';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-dom-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

let ipSeq = 700;
const novoIp = () => `10.5.0.${++ipSeq}`;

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
        resolve({ status: this.status, headers: this._headers, body: parsed, raw: data });
      }
    };
    server.emit('request', req, res);
    setTimeout(() => reject(new Error(`timeout ${method} ${url}`)), 5000).unref();
  });
}

let tokenDono;
let tokenAluno;

before(async () => {
  await db.initDb();
  resetRateLimits();
  const academia = await db.createAcademyWithAdmin({
    academyName: 'Academia Domínio', ownerName: 'Dono Dom', ownerEmail: 'dono-dom@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  tokenDono = (await call('POST', '/api/login', { body: { email: 'dono-dom@teste.com', password: 'senha123' } })).body.token;
  await db.insertMemberWithLogin(academia.id, { name: 'Aluno Dom', email: 'aluno-dom@teste.com', plan: 'Mensal', status: 'Ativo', password: 'senha123' });
  tokenAluno = (await call('POST', '/api/login', { body: { email: 'aluno-dom@teste.com', password: 'senha123' } })).body.token;
});

test('login: senha errada devolve 401 e nenhum token', async () => {
  const r = await call('POST', '/api/login', { body: { email: 'dono-dom@teste.com', password: 'errada-123' } });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
});

test('estático: arquivo ou folha de estilo inexistente devolve 404', async () => {
  assert.equal((await call('GET', '/nao-existe.js')).status, 404);
  assert.equal((await call('GET', '/nao-existe.css')).status, 404);
});

test('estático: scripts compartilhados são servidos (theme-manager expõe toggleFitTheme)', async () => {
  const r = await call('GET', '/theme-manager.js');
  assert.equal(r.status, 200);
  assert.match(String(r.raw), /window\.toggleFitTheme = /);
});

test('painel do dono: dashboard devolve métricas agregadas', async () => {
  const r = await call('GET', '/api/dashboard', { token: tokenDono });
  assert.equal(r.status, 200);
  assert.equal(typeof r.body, 'object');
});

test('cadastro de aluno: e-mail repetido na mesma academia recebe 409', async () => {
  const r = await call('POST', '/api/members', { token: tokenDono, body: { name: 'Repetido', email: 'aluno-dom@teste.com', plan: 'Mensal', status: 'Ativo' } });
  assert.equal(r.status, 409);
});

test('cadastro de aluno: campos obrigatórios ausentes recebem 400', async () => {
  const r = await call('POST', '/api/members', { token: tokenDono, body: { name: '', email: '' } });
  assert.equal(r.status, 400);
});

test('aluno: não lê o financeiro nem cadastra outros alunos (403)', async () => {
  assert.equal((await call('GET', '/api/financeiro', { token: tokenAluno })).status, 403);
  assert.equal((await call('POST', '/api/members', { token: tokenAluno, body: { name: 'X', email: 'x@teste.com' } })).status, 403);
});

test('sem sessão: rota protegida recusa com 401', async () => {
  assert.equal((await call('GET', '/api/members')).status, 401);
});

test('saúde: o servidor responde a /api/auth/me só com sessão válida', async () => {
  assert.equal((await call('GET', '/api/auth/me', { token: tokenDono })).status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: 'token-falso' })).status, 401);
});

test('cache: JS e CSS revalidam (no-cache + ETag) e recebem 304 quando não mudaram', async () => {
  const primeira = await call('GET', '/theme-manager.js');
  assert.equal(primeira.status, 200);
  assert.equal(primeira.headers['cache-control'], 'no-cache');
  const etag = primeira.headers['etag'];
  assert.ok(etag, 'ETag presente');
  const req2 = await call('GET', '/theme-manager.js', { ip: novoIp() });
  assert.equal(req2.status, 200);
  // segunda requisição com If-None-Match: precisa do cabeçalho na chamada
  const { Readable: R } = require('node:stream');
  const revalida = await new Promise((resolve) => {
    const req = R.from([]);
    req.method = 'GET';
    req.url = '/theme-manager.js';
    req.socket = { remoteAddress: novoIp() };
    req.headers = { host: 'localhost:3000', 'if-none-match': etag };
    const res = {
      req, _headers: {},
      setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
      getHeader(k) { return this._headers[k.toLowerCase()]; },
      writeHead(status, h = {}) { this.status = status; for (const [k, v] of Object.entries(h)) this._headers[k.toLowerCase()] = v; },
      end() { resolve({ status: this.status }); }
    };
    server.emit('request', req, res);
  });
  assert.equal(revalida.status, 304);
});

test('cache: HTML continua sem cache (no-store) para não servir telas antigas', async () => {
  const r = await call('GET', '/login.html');
  assert.equal(r.status, 200);
  assert.match(String(r.headers['cache-control']), /no-store/);
});
