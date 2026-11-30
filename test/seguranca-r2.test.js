/*
  Segunda rodada de correções de segurança/performance (A1 a A9): hash legado como senha,
  tabela ausente x erro real, JWT_SECRET em produção, sessão de aluno excluído, equipamentos por
  papel, rate limiter sem varredura e sem evicção de vítima, corpo UTF-8 em chunks e scrypt assíncrono.
  Cada item tem cenário feliz, de borda e de erro.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-seguranca-r2-com-mais-de-32-caracteres';
delete process.env.SUPER_ADMIN_EMAIL;
delete process.env.SUPER_ADMIN_PASSWORD;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-r2-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const dbCore = require('../backend/db-core');
const auth = require('../backend/auth');
const security = require('../backend/security');
const http = require('../backend/http-utils');
const { server, resetRateLimits } = require('../backend/server');

let ipSeq = 100;
const novoIp = () => `10.88.0.${++ipSeq}`;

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

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const login = (email, password) => call('POST', '/api/login', { body: { email, password } });

let acad, tokenDono, tokenAluno, tokenFunc;

before(async () => {
  resetRateLimits();
  acad = await db.createAcademyWithAdmin({
    academyName: 'Academia R2', ownerName: 'Dono R2', ownerEmail: 'dono-r2@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  await db.insertMemberWithLogin(acad.id, {
    name: 'Aluno R2', email: 'aluno-r2@teste.com', plan: 'Mensal', planEndDate: '2099-12-31', status: 'Ativo', password: 'senha123'
  });
  await db.sbFetch('users', {
    method: 'POST',
    body: {
      id: crypto.randomUUID(), name: 'Func R2', email: 'func-r2@teste.com', role: 'funcionario',
      academy_id: acad.id, password_hash: dbCore.hashPassword('senha123'), created_at: new Date().toISOString()
    }
  });
  tokenDono = (await login('dono-r2@teste.com', 'senha123')).body.token;
  tokenAluno = (await login('aluno-r2@teste.com', 'senha123')).body.token;
  tokenFunc = (await login('func-r2@teste.com', 'senha123')).body.token;
});

after(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });
beforeEach(() => { resetRateLimits(); http.clearAcademyStatusCache(); });

// ── A1: o hash armazenado não vale como senha ─────────────────────────────
test('A1: enviar o próprio hash SHA-256 como senha é recusado (sync e async)', async () => {
  const senha = 'senha123';
  const hash = sha256(senha);
  assert.equal(dbCore.verifyPassword(hash, hash), false);
  assert.equal(dbCore.verifyPassword(hash.toUpperCase(), hash), false);
  assert.equal(await dbCore.verifyPasswordAsync(hash, hash), false);
  assert.equal(await dbCore.verifyPasswordAsync(` ${hash} `, hash), false);
});

test('A1: senha legítima em SHA-256 e texto puro continuam validando', async () => {
  assert.equal(dbCore.verifyPassword('senha123', sha256('senha123')), true);
  assert.equal(await dbCore.verifyPasswordAsync('senha123', sha256('senha123')), true);
  assert.equal(await dbCore.verifyPasswordAsync('errada', sha256('senha123')), false);
  // texto puro só vale quando o armazenado NÃO parece um hash SHA-256
  assert.equal(dbCore.verifyPassword('abc123', 'abc123'), true);
  assert.equal(await dbCore.verifyPasswordAsync('abc123', 'abc123'), true);
  assert.equal(await dbCore.verifyPasswordAsync('abc124', 'abc123'), false);
});

test('A1: login com o hash como senha dá 401 e a conta não muda; senha certa migra para scrypt', async () => {
  const email = 'legado-r2@teste.com';
  await db.insertMemberWithLogin(acad.id, { name: 'Legado R2', email, plan: 'Mensal', status: 'Ativo', password: 'senha123' });
  const u = await db.getUserByEmail(email);
  const legado = sha256('senha123');
  await db.sbFetch('users', { method: 'PATCH', query: `id=eq.${u.id}`, body: { password_hash: legado } });

  const ataque = await login(email, legado);
  assert.equal(ataque.status, 401);
  assert.equal((await db.getUserByEmail(email)).passwordHash, legado, 'hash armazenado não pode ser regravado');

  const certo = await login(email, 'senha123');
  assert.equal(certo.status, 200);
  const depois = (await db.getUserByEmail(email)).passwordHash;
  assert.equal(dbCore.isLegacyHash(depois), false);
  assert.equal(dbCore.verifyPassword('senha123', depois), true);
  assert.equal(dbCore.verifyPassword(legado, depois), false);
});

test('A1: upgradeLegacyPassword recusa regravar quando a "senha" é o próprio hash', async () => {
  const hash = sha256('x1y2z3');
  const r = await dbCore.upgradeLegacyPassword({ id: 'qualquer', passwordHash: hash }, hash);
  assert.equal(r, false);
});

// ── A2: só tabela inexistente é tolerada ──────────────────────────────────
test('A2: tabela ausente (PGRST205, 42P01, mensagem de relação) é tolerada pelo orFallback', async () => {
  const casos = [
    Object.assign(new Error("Could not find the table 'public.x' in the schema cache"), { code: 'PGRST205' }),
    Object.assign(new Error('relation "public.x" does not exist'), { code: '42P01' }),
    new Error('relation "x" does not exist')
  ];
  for (const e of casos) {
    assert.equal(dbCore.isMissingTable(e), true, e.message);
    assert.equal(await dbCore.orFallback(Promise.reject(e), 'vazio'), 'vazio');
  }
  assert.equal(await dbCore.orFallback(Promise.resolve('ok'), 'vazio'), 'ok');
});

test('A2: erro de rede, permissão, coluna ausente e 5xx propagam (não viram sucesso silencioso)', async () => {
  const casos = [
    new TypeError('fetch failed'),
    Object.assign(new Error('permission denied for table biometrias'), { code: '42501', status: 403 }),
    Object.assign(new Error('column "nome_x" does not exist'), { code: '42703' }),
    new Error('relation "equipamentos" column "nome_x" does not exist'),
    Object.assign(new Error('Erro Supabase HTTP 503'), { status: 503 }),
    null
  ];
  for (const e of casos) {
    assert.equal(Boolean(dbCore.isMissingTable(e)), false, String(e && e.message));
    if (e) await assert.rejects(dbCore.orFallback(Promise.reject(e), null), e);
  }
});

// ── A3: JWT_SECRET forte em produção ──────────────────────────────────────
test('A3: produção exige JWT_SECRET com 32+ caracteres; teste e desenvolvimento mantêm o comportamento', () => {
  const forte = 'a'.repeat(32);
  assert.equal(auth.resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: forte }), forte);
  assert.throws(() => auth.resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'x' }), /32/);
  assert.throws(() => auth.resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(31) }), /32/);
  assert.throws(() => auth.resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: ' '.repeat(40) }), /JWT_SECRET/);
  assert.throws(() => auth.resolveJwtSecret({ NODE_ENV: 'production' }), /JWT_SECRET/);
  assert.equal(auth.resolveJwtSecret({ NODE_ENV: 'test', JWT_SECRET: 'x' }), 'x');
  assert.equal(auth.resolveJwtSecret({ NODE_ENV: 'development', JWT_SECRET: 'curto' }), 'curto');
});

// ── A4: sessão de aluno excluído ──────────────────────────────────────────
test('A4: checkAcademyActive recusa sessão cujo membro ou usuário não existe mais (e cacheia)', async () => {
  let consultas = 0;
  const fake = {
    async getAcademyById() { return { id: 'a1', status: 'Ativa' }; },
    async getUserById(id) { consultas += 1; return id === 'u-ok' ? { id } : null; },
    async getMemberById(id) { consultas += 1; return id === 'm-ok' ? { id } : null; }
  };
  let t = 1000;
  const now = () => t;
  const sessao = (userId, memberId) => ({ role: 'aluno', academyId: 'a1', userId, memberId });

  assert.deepEqual(await http.checkAcademyActive(sessao('u-ok', 'm-ok'), { db: fake, now }), { ok: true });
  const antes = consultas;
  assert.deepEqual(await http.checkAcademyActive(sessao('u-ok', 'm-ok'), { db: fake, now }), { ok: true });
  assert.equal(consultas, antes, 'segunda chamada usa o cache');

  const semMembro = await http.checkAcademyActive(sessao('u-ok', 'm-fora'), { db: fake, now });
  assert.equal(semMembro.ok, false);
  assert.ok([401, 403].includes(semMembro.status));
  const semUsuario = await http.checkAcademyActive(sessao('u-fora', 'm-ok'), { db: fake, now });
  assert.equal(semUsuario.ok, false);

  // borda: gestor sem memberId só checa o usuário; superadmin e demo passam sem consulta
  assert.deepEqual(await http.checkAcademyActive({ role: 'admin', academyId: 'a1', userId: 'u-ok', memberId: null }, { db: fake, now }), { ok: true });
  const c = consultas;
  assert.deepEqual(await http.checkAcademyActive({ role: 'superadmin', userId: 'x' }, { db: fake, now }), { ok: true });
  assert.deepEqual(await http.checkAcademyActive({ role: 'admin', academyId: 'a1', isDemo: true, userId: 'demo-admin' }, { db: fake, now }), { ok: true });
  assert.equal(consultas, c);

  // cache expira: depois do TTL a exclusão é percebida
  fake.getMemberById = async () => null;
  t += 31_000;
  assert.equal((await http.checkAcademyActive(sessao('u-ok', 'm-ok'), { db: fake, now })).ok, false);
});

test('A4: aluno excluído com token ainda válido recebe 401/403 na API', async () => {
  await db.insertMemberWithLogin(acad.id, {
    name: 'Aluno Excluído', email: 'excluido-r2@teste.com', plan: 'Mensal', planEndDate: '2099-12-31', status: 'Ativo', password: 'senha123'
  });
  const l = await login('excluido-r2@teste.com', 'senha123');
  assert.equal(l.status, 200);
  assert.equal((await call('GET', '/api/aluno/perfil', { token: l.body.token })).status, 200);

  await db.deleteMember(l.body.memberId);
  http.clearAcademyStatusCache();
  const r = await call('GET', '/api/aluno/perfil', { token: l.body.token });
  assert.ok([401, 403].includes(r.status), `status ${r.status}`);
});

// ── A5: equipamentos por papel ────────────────────────────────────────────
test('A5: GET /api/equipamentos — admin e funcionário 200, aluno 403', async () => {
  assert.equal((await call('GET', '/api/equipamentos', { token: tokenDono })).status, 200);
  assert.equal((await call('GET', '/api/equipamentos', { token: tokenFunc })).status, 200);
  const aluno = await call('GET', '/api/equipamentos', { token: tokenAluno });
  assert.equal(aluno.status, 403);
  assert.equal((await call('GET', '/api/equipamentos')).status, 401);
});

// ── A6: rate limiter sem varredura por requisição ─────────────────────────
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

test('A6: com o mapa saturado, chave nova custa O(1) iterações (não O(maxKeys))', () => {
  for (const tamanho of [50, 2000]) {
    const t = 1000;
    const rl = security.createRateLimiter({ max: 5, windowMs: 60000, now: () => t, maxKeys: tamanho });
    for (let i = 0; i < tamanho; i++) rl.record(`k${i}`);
    assert.equal(rl.size(), tamanho);
    const iteracoes = contarIteracoes(() => {
      rl.peek('nova');
      rl.record('nova');
      rl.consume('nova2');
    });
    assert.ok(iteracoes <= 10, `${iteracoes} iterações com mapa de ${tamanho}`);
    rl.reset();
  }
});

test('A6: entradas expiradas saem em ordem e o mapa volta a aceitar chaves novas', () => {
  let t = 1000;
  const rl = security.createRateLimiter({ max: 5, windowMs: 1000, now: () => t, maxKeys: 3 });
  rl.record('a'); t += 10; rl.record('b'); t += 10; rl.record('c');
  assert.equal(rl.size(), 3);
  // R1: saturado, a chave nova NÃO é bloqueada (sem DoS global), mas também não é gravada.
  assert.equal(rl.peek('d').blocked, false, 'saturado: chave nova passa, sem bloquear');
  assert.equal(rl.record('d'), 0);
  assert.equal(rl.size(), 3, 'teto de memória preservado');
  t += 995; // 'a' e 'b' expiraram, 'c' não
  assert.equal(rl.peek('d').blocked, false);
  assert.equal(rl.record('d'), 1);
  assert.equal(rl.size(), 2);
  assert.equal(rl.peek('c').blocked, false);
  rl.reset();
});

// ── A7: vítima com falhas não é evictada ──────────────────────────────────
test('A7: contador da vítima com 4 falhas sobrevive ao teto e continua bloqueando na 5ª', () => {
  const t = 1000;
  const rl = security.createRateLimiter({ max: 5, windowMs: 60000, now: () => t, maxKeys: 3 });
  for (let i = 0; i < 4; i++) rl.record('vitima');
  rl.record('x'); rl.record('y');
  assert.equal(rl.size(), 3);
  // atacante entra com chaves novas: não são gravadas (R1: e também não bloqueiam ninguém), ninguém é evictado
  assert.equal(rl.peek('atacante').blocked, false);
  assert.equal(rl.record('atacante'), 0);
  assert.equal(rl.size(), 3);
  assert.equal(rl.record('vitima'), 5);
  assert.equal(rl.peek('vitima').blocked, true, 'a vítima não ganhou tentativas extras');
  rl.reset();
});

test('A7: borda — sem saturação nada é recusado e o contador acumula normalmente', () => {
  const t = 1000;
  const rl = security.createRateLimiter({ max: 2, windowMs: 60000, now: () => t, maxKeys: 5 });
  assert.equal(rl.peek('a').blocked, false);
  assert.equal(rl.record('a'), 1);
  assert.equal(rl.record('a'), 2);
  assert.equal(rl.peek('a').blocked, true);
  rl.clear('a');
  assert.equal(rl.peek('a').blocked, false);
  rl.reset();
});

// ── A8: corpo UTF-8 partido entre chunks ──────────────────────────────────
function lerCorpo(chunks) {
  const req = new EventEmitter();
  const p = http.parseBody(req);
  setImmediate(() => { for (const c of chunks) req.emit('data', c); req.emit('end'); });
  return p;
}

test('A8: caractere multibyte partido entre dois chunks é lido corretamente', async () => {
  const buf = Buffer.from(JSON.stringify({ nome: 'João Gonçalves 💪' }), 'utf8');
  const corte = buf.indexOf(Buffer.from('ã')) + 1; // no meio dos 2 bytes de "ã"
  const out = await lerCorpo([buf.subarray(0, corte), buf.subarray(corte)]);
  assert.equal(out.nome, 'João Gonçalves 💪');
  // emoji (4 bytes) partido byte a byte
  const bytes = Buffer.from(JSON.stringify({ e: '💪' }), 'utf8');
  const out2 = await lerCorpo([...bytes].map(b => Buffer.from([b])));
  assert.equal(out2.e, '💪');
});

test('A8: borda e erro — corpo vazio, JSON inválido e payload grande', async () => {
  assert.deepEqual(await lerCorpo([]), {});
  await assert.rejects(lerCorpo([Buffer.from('{"a":')]), { status: 400 });
  await assert.rejects(lerCorpo([Buffer.alloc(600_000, 97), Buffer.alloc(600_000, 97)]), { status: 413 });
});

// ── A9: scrypt assíncrono no login ────────────────────────────────────────
test('A9: verifyPasswordAsync/hashPasswordAsync não usam scryptSync e mantêm o formato do hash', async () => {
  const original = crypto.scryptSync;
  crypto.scryptSync = () => { throw new Error('scryptSync bloquearia o event loop'); };
  let hash;
  try {
    hash = await dbCore.hashPasswordAsync('segredo1');
    assert.equal(await dbCore.verifyPasswordAsync('segredo1', hash), true);
    assert.equal(await dbCore.verifyPasswordAsync('outra', hash), false);
  } finally {
    crypto.scryptSync = original;
  }
  assert.match(hash, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
  // compatível nos dois sentidos com a versão síncrona
  assert.equal(dbCore.verifyPassword('segredo1', hash), true);
  assert.equal(await dbCore.verifyPasswordAsync('sync1', dbCore.hashPassword('sync1')), true);
});

test('A9: borda e erro — armazenado vazio ou malformado dá false sem lançar', async () => {
  assert.equal(await dbCore.verifyPasswordAsync('x', ''), false);
  assert.equal(await dbCore.verifyPasswordAsync('x', null), false);
  assert.equal(await dbCore.verifyPasswordAsync('x', 'salt:'), false);
  assert.equal(await dbCore.verifyPasswordAsync('x', 'salt:zz'), false);
});

test('A9: login válido 200, senha errada e e-mail inexistente dão a mesma resposta 401', async () => {
  const ok = await login('aluno-r2@teste.com', 'senha123');
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  const errada = await login('aluno-r2@teste.com', 'senhaerrada');
  const inexistente = await login('ninguem-r2@teste.com', 'senhaerrada');
  assert.equal(errada.status, 401);
  assert.equal(inexistente.status, 401);
  assert.deepEqual(errada.body, inexistente.body);
  assert.deepEqual(errada.body, { error: 'E-mail ou senha inválidos.' });
});
