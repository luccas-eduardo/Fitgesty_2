/*
  Terceira rodada do review de segurança/performance (R1 a R3):
  R1  limitador saturado não pode virar negação de serviço global (nem soltar vítima),
      e o ataque distribuído contra UMA conta continua limitado (contador por conta);
  R2  IP do cliente contado a partir da direita do X-Forwarded-For;
  R3  /api/auth/me revalida academia suspensa e aluno excluído.
  Cada item tem cenário feliz, de borda e de erro.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-rate-limit-r3-com-mais-de-32-caracteres';
delete process.env.SUPER_ADMIN_EMAIL;
delete process.env.SUPER_ADMIN_PASSWORD;
delete process.env.TRUST_PROXY;

const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-r3-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const security = require('../backend/security');
const http = require('../backend/http-utils');
const limits = require('../backend/rate-limits');
const { server, resetRateLimits } = require('../backend/server');

let ipSeq = 0;
const novoIp = () => `10.99.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`;

function call(method, url, { token, body, ip = novoIp(), headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = Readable.from(payload ? [Buffer.from(payload)] : []);
    req.method = method;
    req.url = url;
    req.socket = { remoteAddress: ip };
    req.headers = { host: 'localhost:3000', 'content-type': 'application/json', ...headers };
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

const SENHA = 'senha123';
const login = (email, password, opts = {}) => call('POST', '/api/login', { body: { email, password }, ...opts });

// Conta quantas iterações de Map o callback provoca (custo por requisição não pode crescer com o mapa).
function contarIteracoes(fn) {
  const proto = Map.prototype;
  const originais = { it: proto[Symbol.iterator], entries: proto.entries, values: proto.values, keys: proto.keys, forEach: proto.forEach };
  let n = 0;
  const embrulha = (orig) => function () {
    const it = orig.apply(this, arguments);
    return {
      next() { const r = it.next(); if (!r.done) n += 1; return r; },
      [Symbol.iterator]() { return this; }
    };
  };
  proto[Symbol.iterator] = embrulha(originais.it);
  proto.entries = embrulha(originais.entries);
  proto.values = embrulha(originais.values);
  proto.keys = embrulha(originais.keys);
  proto.forEach = function (cb, thisArg) { for (const [k, v] of originais.entries.call(this)) { n += 1; cb.call(thisArg, v, k, this); } };
  try { fn(); } finally {
    proto[Symbol.iterator] = originais.it; proto.entries = originais.entries;
    proto.values = originais.values; proto.keys = originais.keys; proto.forEach = originais.forEach;
  }
  return n;
}

// Enche o limitador com chaves vivas "lixo" até o teto (10000 por padrão).
function saturar(limiter, prefixo) {
  for (let i = 0; i < 10000; i++) limiter.record(`${prefixo}${i}`);
  assert.equal(limiter.size(), 10000);
}
function saturarLogin() {
  saturar(limits.loginLimiter, 'lixo-a|');
  saturar(limits.loginIpLimiter, 'lixo-ip-');
  saturar(limits.loginAccountLimiter, 'lixo-conta-');
}

let acad, tokenDono, tokenAluno;

before(async () => {
  resetRateLimits();
  acad = await db.createAcademyWithAdmin({
    academyName: 'Academia R3', ownerName: 'Dono R3', ownerEmail: 'dono-r3@teste.com',
    password: SENHA, plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  await db.insertMemberWithLogin(acad.id, {
    name: 'Aluno R3', email: 'aluno-r3@teste.com', plan: 'Mensal', planEndDate: '2099-12-31', status: 'Ativo', password: SENHA
  });
  tokenDono = (await login('dono-r3@teste.com', SENHA)).body.token;
  tokenAluno = (await login('aluno-r3@teste.com', SENHA)).body.token;
});

after(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });
beforeEach(() => { resetRateLimits(); http.clearAcademyStatusCache(); });
afterEach(() => { delete process.env.TRUST_PROXY; delete process.env.SUPER_ADMIN_EMAIL; delete process.env.SUPER_ADMIN_PASSWORD; });

// ══════════════════════════════════════════════════════════════════════════
// R1 — limitador saturado (unidade)
// ══════════════════════════════════════════════════════════════════════════
test('R1(a): mapa saturado NÃO bloqueia chave nova (sem DoS global) e não a grava', () => {
  const t = 1000;
  const rl = security.createRateLimiter({ max: 5, windowMs: 60000, now: () => t, maxKeys: 3 });
  rl.record('a'); rl.record('b'); rl.record('c');
  assert.equal(rl.size(), 3);
  assert.deepEqual(rl.peek('nova'), { blocked: false, retryAfterSec: 0 });
  assert.equal(rl.record('nova'), 0, 'chave nova não é gravada com o mapa cheio');
  assert.equal(rl.consume('nova2').blocked, false);
  assert.equal(rl.size(), 3, 'teto de memória preservado');
  rl.reset();
});

test('R1(b): contador com falhas recentes nunca é descartado antes da janela expirar', () => {
  let t = 1000;
  const rl = security.createRateLimiter({ max: 5, windowMs: 60000, now: () => t, maxKeys: 3 });
  for (let i = 0; i < 4; i++) rl.record('vitima');
  rl.record('x'); rl.record('y');
  assert.equal(rl.size(), 3);
  for (let i = 0; i < 50; i++) { rl.peek(`atacante${i}`); rl.record(`atacante${i}`); }
  assert.equal(rl.size(), 3);
  assert.equal(rl.record('vitima'), 5, 'a vítima continua contando de 4 para 5');
  assert.equal(rl.peek('vitima').blocked, true);
  t += 61000; // janela expira: só então o contador some
  assert.equal(rl.peek('vitima').blocked, false);
  assert.equal(rl.record('vitima'), 1);
  rl.reset();
});

test('R1(d): memória com teto e custo por requisição independente do tamanho do mapa', () => {
  for (const tamanho of [50, 2000]) {
    const rl = security.createRateLimiter({ max: 5, windowMs: 60000, now: () => 1000, maxKeys: tamanho });
    for (let i = 0; i < tamanho; i++) rl.record(`k${i}`);
    const iteracoes = contarIteracoes(() => {
      rl.peek('nova');
      rl.record('nova');
      rl.consume('nova2');
    });
    assert.ok(iteracoes <= 10, `${iteracoes} iterações com mapa de ${tamanho}`);
    for (let i = 0; i < 100; i++) rl.record(`extra${i}`);
    assert.equal(rl.size(), tamanho);
    rl.reset();
  }
});

test('R1 borda: expiradas liberam espaço e a chave nova volta a ser gravada', () => {
  let t = 1000;
  const rl = security.createRateLimiter({ max: 5, windowMs: 1000, now: () => t, maxKeys: 2 });
  rl.record('a'); rl.record('b');
  assert.equal(rl.record('c'), 0);
  t += 1001;
  assert.equal(rl.record('c'), 1);
  assert.equal(rl.size(), 1);
  rl.reset();
});

// ══════════════════════════════════════════════════════════════════════════
// R1 — login por HTTP
// ══════════════════════════════════════════════════════════════════════════
test('R1(a) HTTP: com todos os limitadores de login saturados, usuário legítimo de IP novo loga', async () => {
  saturarLogin();
  const r = await login('dono-r3@teste.com', SENHA);
  assert.equal(r.status, 200);
  assert.ok(r.body.token);
  assert.equal(limits.loginLimiter.size(), 10000, 'o mapa não passou do teto');
  assert.equal(limits.loginAccountLimiter.size(), 10000);
});

test('R1(a) HTTP: superadmin também entra com o mapa saturado', async () => {
  process.env.SUPER_ADMIN_EMAIL = 'master-r3@teste.com';
  process.env.SUPER_ADMIN_PASSWORD = 'senha-mestre-r3-bem-longa';
  saturarLogin();
  const r = await login('master-r3@teste.com', 'senha-mestre-r3-bem-longa');
  assert.equal(r.status, 200);
  assert.equal(r.body.role, 'superadmin');
});

test('R1(a) HTTP: erro — com o mapa saturado, senha errada continua 401 (não vira 429 nem 200)', async () => {
  saturarLogin();
  assert.equal((await login('dono-r3@teste.com', 'errada')).status, 401);
});

test('R1(a) HTTP: leads/captação de IP novo passam com o limitador saturado', async () => {
  saturar(limits.leadsLimiter, 'lixo-leads-');
  const r = await call('POST', '/api/leads/capturar', { body: { answers: {} } });
  assert.equal(r.status, 400, 'chegou à validação (não foi barrado por 429)');
  saturar(limits.privacidadeLimiter, 'lixo-priv-');
  const p = await call('POST', '/api/privacidade/pedidos', { body: {} });
  assert.notEqual(p.status, 429);
});

test('R1(b) HTTP: vítima com 4 falhas no IP+e-mail continua bloqueada na 5ª mesmo com mapa saturado', async () => {
  const ip = novoIp();
  for (let i = 0; i < 4; i++) assert.equal((await login('dono-r3@teste.com', 'errada', { ip })).status, 401);
  saturarLogin();
  assert.equal((await login('dono-r3@teste.com', 'errada', { ip })).status, 401, '5ª falha ainda é processada');
  assert.equal((await login('dono-r3@teste.com', SENHA, { ip })).status, 429, 'e a 6ª, com senha certa, é barrada');
});

test('R1(c) HTTP: muitos IPs contra UMA conta acabam bloqueados para essa conta, sem afetar outras', async () => {
  const falhas = limits.LOGIN_ACCOUNT_MAX_FAILS;
  assert.ok(falhas >= 10 && falhas <= 50, `limite por conta razoável (${falhas})`);
  for (let i = 0; i < falhas; i++) {
    assert.equal((await login('dono-r3@teste.com', 'errada')).status, 401, `falha ${i + 1} de IP distinto`);
  }
  const barrado = await login('dono-r3@teste.com', SENHA);
  assert.equal(barrado.status, 429, 'IP novo, senha certa, mas a conta está sob ataque');
  assert.ok(barrado.headers['retry-after']);
  assert.equal((await login(' DONO-R3@teste.com ', SENHA)).status, 429, 'normalização do e-mail não contorna');
  assert.equal((await login('aluno-r3@teste.com', SENHA)).status, 200, 'outra conta não é afetada');
});

test('R1(c) HTTP: o limite por conta vale mesmo com o mapa IP+e-mail saturado', async () => {
  saturar(limits.loginLimiter, 'lixo-a|');
  saturar(limits.loginIpLimiter, 'lixo-ip-');
  for (let i = 0; i < limits.LOGIN_ACCOUNT_MAX_FAILS; i++) await login('dono-r3@teste.com', 'errada');
  assert.equal((await login('dono-r3@teste.com', SENHA)).status, 429);
  assert.equal((await login('aluno-r3@teste.com', SENHA)).status, 200);
});

test('R1(c) borda: abaixo do limite por conta o login legítimo segue passando', async () => {
  for (let i = 0; i < limits.LOGIN_ACCOUNT_MAX_FAILS - 1; i++) await login('dono-r3@teste.com', 'errada');
  assert.equal((await login('dono-r3@teste.com', SENHA)).status, 200);
});

// ══════════════════════════════════════════════════════════════════════════
// R2 — IP do cliente contado a partir da direita
// ══════════════════════════════════════════════════════════════════════════
const reqXff = (xff, socketIp = '1.1.1.1') => ({ socket: { remoteAddress: socketIp }, headers: xff === undefined ? {} : { 'x-forwarded-for': xff } });

test('R2: com TRUST_PROXY=N pega o N-ésimo a partir da direita, ignorando XFF forjado à esquerda', () => {
  assert.equal(security.clientIp(reqXff('666.6.6.6, 9.9.9.9, 2.2.2.2'), { TRUST_PROXY: '1' }), '2.2.2.2');
  assert.equal(security.clientIp(reqXff('666.6.6.6, 9.9.9.9, 2.2.2.2'), { TRUST_PROXY: '2' }), '9.9.9.9');
  assert.equal(security.clientIp(reqXff('9.9.9.9, 2.2.2.2'), { TRUST_PROXY: '2' }), '9.9.9.9', 'lista com exatamente N entradas');
});

test('R2 borda: lista mais curta que N, vazia ou ausente usa o endereço da conexão', () => {
  assert.equal(security.clientIp(reqXff('forjado'), { TRUST_PROXY: '2' }), '1.1.1.1');
  assert.equal(security.clientIp(reqXff('forjado, outro'), { TRUST_PROXY: '3' }), '1.1.1.1');
  assert.equal(security.clientIp(reqXff(''), { TRUST_PROXY: '1' }), '1.1.1.1');
  assert.equal(security.clientIp(reqXff(undefined), { TRUST_PROXY: '1' }), '1.1.1.1');
});

test('R2 erro: TRUST_PROXY ausente, zero, negativo ou inválido ignora o XFF', () => {
  for (const v of [undefined, '', '0', '-1', 'abc']) {
    assert.equal(security.clientIp(reqXff('9.9.9.9, 2.2.2.2'), { TRUST_PROXY: v }), '1.1.1.1', String(v));
  }
});

test('R2 HTTP: XFF forjado rotativo com TRUST_PROXY maior que os saltos reais não escapa do limite', async () => {
  process.env.TRUST_PROXY = '2'; // o proxy real é só 1: a lista tem 1 entrada, toda ela controlada pelo cliente
  const socket = '10.50.0.1';
  for (let i = 0; i < 5; i++) {
    const r = await login('dono-r3@teste.com', 'errada', { ip: socket, headers: { 'x-forwarded-for': `203.0.113.${i + 1}` } });
    assert.equal(r.status, 401);
  }
  const r6 = await login('dono-r3@teste.com', SENHA, { ip: socket, headers: { 'x-forwarded-for': '203.0.113.99' } });
  assert.equal(r6.status, 429, 'todas as tentativas contaram para o IP da conexão');
});

// ══════════════════════════════════════════════════════════════════════════
// R3 — /api/auth/me revalida academia e usuário
// ══════════════════════════════════════════════════════════════════════════
test('R3: sessão normal recebe 200; sem token 401', async () => {
  const r = await call('GET', '/api/auth/me', { token: tokenDono });
  assert.equal(r.status, 200);
  assert.equal(r.body.role, 'admin');
  assert.equal((await call('GET', '/api/auth/me', { token: tokenAluno })).status, 200);
  assert.equal((await call('GET', '/api/auth/me')).status, 401);
});

test('R3: academia suspensa recebe 403 em /api/auth/me', async () => {
  await db.updateAcademyStatus(acad.id, 'Suspensa');
  http.clearAcademyStatusCache();
  try {
    assert.equal((await call('GET', '/api/auth/me', { token: tokenDono })).status, 403);
    assert.equal((await call('GET', '/api/auth/me', { token: tokenAluno })).status, 403);
  } finally {
    await db.updateAcademyStatus(acad.id, 'Ativa');
    http.clearAcademyStatusCache();
  }
  assert.equal((await call('GET', '/api/auth/me', { token: tokenDono })).status, 200);
});

test('R3: aluno excluído com token ainda válido recebe 401 em /api/auth/me', async () => {
  await db.insertMemberWithLogin(acad.id, {
    name: 'Aluno Excluído R3', email: 'excluido-r3@teste.com', plan: 'Mensal', planEndDate: '2099-12-31', status: 'Ativo', password: SENHA
  });
  const l = await login('excluido-r3@teste.com', SENHA);
  assert.equal(l.status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: l.body.token })).status, 200);
  await db.deleteMember(l.body.memberId);
  http.clearAcademyStatusCache();
  assert.equal((await call('GET', '/api/auth/me', { token: l.body.token })).status, 401);
});

test('R3 borda: superadmin e sessão sem academia passam sem consulta', async () => {
  process.env.SUPER_ADMIN_EMAIL = 'master-r3@teste.com';
  process.env.SUPER_ADMIN_PASSWORD = 'senha-mestre-r3-bem-longa';
  const l = await login('master-r3@teste.com', 'senha-mestre-r3-bem-longa');
  assert.equal(l.status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: l.body.token })).status, 200);
});
