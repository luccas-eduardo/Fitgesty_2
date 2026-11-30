/*
  Onda 12 — Parte B e C (Seed Starter x Pro e isolamento multi-tenant via API).
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-o12-seed-'));
const seedDbPath = path.join(tmpDir, 'db.json');

// Popula um banco isolado com scripts/seed-local.js antes de subir o servidor em memória.
const seedRun = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'seed-local.js'), '--reset'], {
  env: { ...process.env, FITGESTY_LOCAL_DB: '1', FITGESTY_LOCAL_DB_PATH: seedDbPath },
  encoding: 'utf8'
});
if (seedRun.status !== 0) {
  throw new Error(`seed-local.js falhou: ${seedRun.stderr || seedRun.stdout}`);
}

process.env.FITGESTY_LOCAL_DB = '1';
process.env.FITGESTY_LOCAL_DB_PATH = seedDbPath;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-onda12-seed-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre@example.com';
process.env.SUPER_ADMIN_PASSWORD = '12345';

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

let ipSeq = 200;
const novoIp = () => `10.17.0.${++ipSeq}`;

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

before(async () => {
  await db.initDb();
  resetRateLimits();
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Parte B (API + Seed): Starter tem 3 alunos, 3 equipamentos, 2 avisos, 1 tarefa, 0 leads e fica fora da busca em Campinas', async () => {
  const loginStarter = await call('POST', '/api/login', { body: { email: 'starter@example.com', password: 'senha1234' } });
  assert.equal(loginStarter.status, 200);
  const tokStarter = loginStarter.body.token;

  const loginPro = await call('POST', '/api/login', { body: { email: 'dono@example.com', password: 'senha1234' } });
  assert.equal(loginPro.status, 200);
  const tokPro = loginPro.body.token;

  const capStarter = await call('GET', '/api/captacao/alunos', { token: tokStarter });
  assert.equal(capStarter.status, 200);
  assert.equal(capStarter.body.disponivel, false);
  assert.equal(capStarter.body.plano, 'Starter');

  const buscaCampinas = await call('GET', '/api/captacao/academias?cidade=Campinas');
  assert.equal(buscaCampinas.status, 200);
  assert.equal(
    (buscaCampinas.body.academias || []).some(a => /Starter/i.test(a.name)),
    false,
    'Academia Starter não pode aparecer na busca de alunos mesmo com cidade Campinas'
  );

  const memStarter = await call('GET', '/api/members', { token: tokStarter });
  assert.equal(memStarter.status, 200);
  assert.equal(memStarter.body.length, 3);
  assert.ok(memStarter.body.some(m => m.status === 'Pendente'));
  assert.ok(memStarter.body.filter(m => m.status === 'Ativo').length === 2);

  const memPro = await call('GET', '/api/members', { token: tokPro });
  assert.equal(memPro.status, 200);
  assert.equal(memPro.body.some(m => m.email.includes('starter@example.com')), false);
  assert.equal(memStarter.body.some(m => m.email === 'aluno@example.com'), false);

  const eqStarter = await call('GET', '/api/equipamentos', { token: tokStarter });
  assert.equal(eqStarter.status, 200);
  assert.equal(eqStarter.body.length, 3);

  const avStarter = await call('GET', '/api/announcements', { token: tokStarter });
  assert.equal(avStarter.status, 200);
  assert.equal(avStarter.body.length, 2);

  const tkStarter = await call('GET', '/api/tasks', { token: tokStarter });
  assert.equal(tkStarter.status, 200);
  assert.equal(tkStarter.body.length, 1);

  // Parte C: objetivo legado de reservas não existe mais no seed
  const seedRaw = fs.readFileSync(seedDbPath, 'utf8');
  assert.doesNotMatch(seedRaw, /Controle de catraca & reservas/);
});
