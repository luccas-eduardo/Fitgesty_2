/*
  Testes de segurança do backend (in-process, sem abrir porta TCP).
  Banco: arquivo JSON temporário via FITGESTY_LOCAL_DB=1 + FITGESTY_LOCAL_DB_PATH.
  Cobre: sessão só por Bearer, cookie de sessão, logout com revogação, cabeçalhos,
  CORS, rate limiting, isolamento multi-tenant (IDOR) e RBAC.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-de-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-12345';
delete process.env.ALLOWED_ORIGINS;
delete process.env.TRUST_PROXY;
delete process.env.ALLOW_DEMO_LOGIN;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { spawnSync } = require('node:child_process');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-sec-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const auth = require('../backend/auth');
const security = require('../backend/security');
const { localFetch } = require('../backend/local-db');
const { server, resetRateLimits, masterBootstrapAllowed } = require('../backend/server');

const SENHA = 'senha-12345';
const ctx = {}; // dados semeados (duas academias)
let ipSeq = 0;
const novoIp = () => `10.0.0.${++ipSeq}`;

// ── HARNESS: injeta req/res simulados no handler real ─────────────────────
function call(method, url, { token, body, cookie, headers = {}, ip = '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = Readable.from(payload ? [Buffer.from(payload)] : []);
    req.method = method;
    req.url = url;
    req.socket = { remoteAddress: ip };
    req.headers = { host: 'localhost:3000', ...headers };
    if (token) req.headers.authorization = `Bearer ${token}`;
    if (cookie) req.headers.cookie = cookie;
    const res = {
      req,
      headersSent: false,
      _headers: {},
      setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
      getHeader(k) { return this._headers[k.toLowerCase()]; },
      writeHead(status, h = {}) {
        this.status = status;
        for (const [k, v] of Object.entries(h)) this._headers[k.toLowerCase()] = v;
        this.headersSent = true;
      },
      end(data) {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch { /* HTML/estático */ }
        resolve({ status: this.status, headers: this._headers, body: parsed, raw: data });
      }
    };
    server.emit('request', req, res);
    setTimeout(() => reject(new Error(`timeout ${method} ${url}`)), 5000).unref();
  });
}

const cookieDe = (r) => String(r.headers['set-cookie'] || '').split(';')[0];

async function login(email, password = SENHA, ip = novoIp()) {
  const r = await call('POST', '/api/login', { body: { email, password }, ip });
  assert.equal(r.status, 200, `login ${email} falhou: ${JSON.stringify(r.body)}`);
  return r;
}

before(async () => {
  const acadA = await db.createAcademyWithAdmin({ academyName: 'Academia A', ownerName: 'Gestor A', ownerEmail: 'admin-a@teste.com', password: SENHA });
  const acadB = await db.createAcademyWithAdmin({ academyName: 'Academia B', ownerName: 'Gestor B', ownerEmail: 'admin-b@teste.com', password: SENHA });
  ctx.A = acadA.id;
  ctx.B = acadB.id;

  ctx.alunoA = await db.insertMemberWithLogin(ctx.A, { name: 'Aluno A', email: 'aluno-a@teste.com', password: SENHA });
  ctx.alunoB = await db.insertMemberWithLogin(ctx.B, { name: 'Aluno B', email: 'aluno-b@teste.com', password: SENHA });
  ctx.equipB = await db.insertEquipamento(ctx.B, { name: 'Esteira B', category: 'Cardio', quantity: 2 });
  ctx.equipA = await db.insertEquipamento(ctx.A, { name: 'Esteira A', category: 'Cardio', quantity: 2 });
  ctx.avisoB = await db.insertAnnouncement(ctx.B, { title: 'Aviso B', message: 'privado de B' });
  ctx.tarefaB = await db.insertTask(ctx.B, { title: 'Tarefa B', responsible: 'x' });
  ctx.despesaB = await db.inserirDespesa(ctx.B, { descricao: 'Luz B', valor: 100 });
  // Funcionário da academia A (nenhuma rota cria esse perfil: insere direto na base local).
  await localFetch('users', {
    method: 'POST',
    body: { id: 'func-a', name: 'Func A', email: 'func-a@teste.com', password_hash: db.hashPassword(SENHA), role: 'funcionario', academy_id: ctx.A, created_at: new Date().toISOString() }
  });
});

after(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });
beforeEach(() => { resetRateLimits(); delete process.env.ALLOWED_ORIGINS; delete process.env.ALLOW_DEMO_LOGIN; });

// ══════════════════════════════════════════════════════════════════════════
// 1. SESSÃO: API só por Bearer; cookie só para o portão das páginas
// ══════════════════════════════════════════════════════════════════════════
test('feliz: Bearer válido acessa a API e /api/auth/me devolve o perfil', async () => {
  const l = await login('admin-a@teste.com');
  const me = await call('GET', '/api/auth/me', { token: l.body.token });
  assert.equal(me.status, 200);
  assert.equal(me.body.role, 'admin');
  assert.equal(me.body.academyId, ctx.A);
  const membros = await call('GET', '/api/members', { token: l.body.token });
  assert.equal(membros.status, 200);
  assert.ok(Array.isArray(membros.body));
});

test('erro: cookie de sessão sozinho NÃO autentica a API (401)', async () => {
  const l = await login('admin-a@teste.com');
  const cookie = cookieDe(l);
  assert.match(cookie, /^fit_session=/);
  for (const rota of ['/api/auth/me', '/api/members', '/api/dashboard', '/api/equipamentos']) {
    const r = await call('GET', rota, { cookie });
    assert.equal(r.status, 401, `${rota} aceitou só o cookie`);
  }
  const nulo = await call('GET', '/api/members', { headers: { authorization: 'Bearer null' }, cookie });
  assert.equal(nulo.status, 401, 'Bearer "null" não pode cair no cookie');
});

test('borda: cookie é de sessão (sem Max-Age/Expires), HttpOnly, SameSite=Lax; Secure só em HTTPS/produção', async () => {
  const l = await login('admin-a@teste.com');
  const c = String(l.headers['set-cookie']);
  assert.match(c, /HttpOnly/);
  assert.match(c, /SameSite=Lax/);
  assert.doesNotMatch(c, /Max-Age|Expires/i);
  assert.doesNotMatch(c, /Secure/);

  const https = await call('POST', '/api/login', {
    body: { email: 'admin-a@teste.com', password: SENHA }, ip: novoIp(), headers: { 'x-forwarded-proto': 'https' }
  });
  assert.match(String(https.headers['set-cookie']), /; Secure/);

  assert.match(security.sessionCookie('t', { headers: {} }, { NODE_ENV: 'production' }), /; Secure/);
});

test('HTML protegido: sem cookie redireciona ao login; com cookie válido serve; perfil errado redireciona', async () => {
  const semCookie = await call('GET', '/admin.html');
  assert.equal(semCookie.status, 302);
  assert.equal(semCookie.headers.location, '/login.html');

  const adm = await login('admin-a@teste.com');
  const ok = await call('GET', '/admin.html', { cookie: cookieDe(adm) });
  assert.equal(ok.status, 200);
  assert.match(String(ok.headers['content-type']), /text\/html/);

  const errado = await call('GET', '/superadmin.html', { cookie: cookieDe(adm) });
  assert.equal(errado.status, 302);
  assert.equal(errado.headers.location, '/admin.html');

  const lixo = await call('GET', '/aluno.html', { cookie: 'fit_session=token.invalido.xxx' });
  assert.equal(lixo.status, 302);
  assert.equal(lixo.headers.location, '/login.html');
});

// ══════════════════════════════════════════════════════════════════════════
// 2. LOGOUT REAL
// ══════════════════════════════════════════════════════════════════════════
test('logout revoga o token (mesmo token passa a dar 401) e limpa o cookie', async () => {
  const l = await login('admin-a@teste.com');
  const cookie = cookieDe(l);
  assert.equal((await call('GET', '/api/auth/me', { token: l.body.token })).status, 200);

  const out = await call('POST', '/api/logout', { token: l.body.token, cookie });
  assert.equal(out.status, 200);
  assert.match(String(out.headers['set-cookie']), /fit_session=;.*Max-Age=0/);

  assert.equal((await call('GET', '/api/auth/me', { token: l.body.token })).status, 401);
  assert.equal((await call('GET', '/api/members', { token: l.body.token })).status, 401);
  // o cookie com o mesmo token também deixa de abrir a página
  const pagina = await call('GET', '/admin.html', { cookie });
  assert.equal(pagina.status, 302);
  assert.equal(pagina.headers.location, '/login.html');
});

test('borda: logout é idempotente e revogar uma sessão não derruba outra do mesmo usuário', async () => {
  const sem = await call('POST', '/api/logout');
  assert.equal(sem.status, 200);
  assert.match(String(sem.headers['set-cookie']), /Max-Age=0/);

  const t1 = (await login('admin-a@teste.com')).body.token;
  const t2 = (await login('admin-a@teste.com')).body.token;
  assert.notEqual(t1, t2);
  await call('POST', '/api/logout', { token: t1 });
  assert.equal((await call('GET', '/api/auth/me', { token: t1 })).status, 401);
  assert.equal((await call('GET', '/api/auth/me', { token: t2 })).status, 200);
});

test('erro: token adulterado ou de outro segredo é rejeitado', async () => {
  const t = (await login('admin-a@teste.com')).body.token;
  const [h, p, s] = t.split('.');
  const adulterado = `${h}.${Buffer.from(JSON.stringify({ role: 'superadmin', exp: 9999999999 })).toString('base64url')}.${s}`;
  assert.equal((await call('GET', '/api/superadmin/academies', { token: adulterado })).status, 401);
  assert.equal((await call('GET', '/api/auth/me', { token: `${h}.${p}.assinatura` })).status, 401);
});

// ══════════════════════════════════════════════════════════════════════════
// 3. JWT_SECRET, DEMO E BOOTSTRAP
// ══════════════════════════════════════════════════════════════════════════
test('JWT_SECRET: produção sem segredo recusa iniciar; dev gera segredo; configurado é usado', () => {
  assert.throws(() => auth.resolveJwtSecret({ NODE_ENV: 'production' }), /JWT_SECRET/);
  assert.throws(() => auth.resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: '   ' }), /JWT_SECRET/);
  assert.throws(() => auth.resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'abc' }), /32/);
  assert.equal(auth.resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(32) }), 'a'.repeat(32));
  assert.ok(auth.resolveJwtSecret({ NODE_ENV: 'test' }).length >= 64);

  // processo real: carregar auth.js em produção sem JWT_SECRET falha com mensagem clara
  const env = { ...process.env, NODE_ENV: 'production' };
  delete env.JWT_SECRET;
  const r = spawnSync(process.execPath, ['-e', "require('./backend/auth')"], {
    cwd: path.join(__dirname, '..'), env, encoding: 'utf8'
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /JWT_SECRET não definido em NODE_ENV=production/);
});

test('modo demo por API desligado por padrão (sem token isDemo); login mestre padrão não nasce em produção', async () => {
  const off = await call('POST', '/api/login', { body: { demoRole: 'admin' }, ip: novoIp() });
  assert.equal(off.status, 400);
  assert.equal(off.body.token, undefined);

  process.env.ALLOW_DEMO_LOGIN = '1';
  const on = await call('POST', '/api/login', { body: { demoRole: 'admin' }, ip: novoIp() });
  assert.equal(on.status, 200);
  assert.equal(on.body.isDemo, true);

  assert.equal(masterBootstrapAllowed({ NODE_ENV: 'production' }), false);
  assert.equal(masterBootstrapAllowed({ NODE_ENV: 'production', SUPER_ADMIN_EMAIL: 'a@b.c', SUPER_ADMIN_PASSWORD: 'x' }), true);
  assert.equal(masterBootstrapAllowed({ NODE_ENV: 'development' }), false);
});

// ══════════════════════════════════════════════════════════════════════════
// 4. CABEÇALHOS E CORS
// ══════════════════════════════════════════════════════════════════════════
function checaCabecalhosBase(r, rotulo) {
  const h = r.headers;
  assert.equal(h['cache-control'], 'no-store, no-cache, must-revalidate, private', `${rotulo}: cache-control`);
  assert.equal(h['pragma'], 'no-cache', `${rotulo}: pragma`);
  assert.equal(h['x-content-type-options'], 'nosniff', `${rotulo}: nosniff`);
  assert.equal(h['referrer-policy'], 'strict-origin-when-cross-origin', `${rotulo}: referrer`);
  assert.equal(h['x-frame-options'], 'DENY', `${rotulo}: xfo`);
  assert.ok(h['permissions-policy'], `${rotulo}: permissions-policy`);
  assert.doesNotMatch(String(h['permissions-policy']), /publickey-credentials/, 'não bloquear WebAuthn');
  const csp = String(h['content-security-policy']);
  for (const diretiva of ["default-src 'self'", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "form-action 'self'", "img-src 'self' data:", "font-src 'self'", "connect-src 'self'"]) {
    assert.ok(csp.includes(diretiva), `${rotulo}: CSP sem "${diretiva}"`);
  }
  const directives = csp.split(';').map(d => d.trim()).filter(Boolean);
  assert.equal(directives.find(d => d.startsWith('connect-src')), "connect-src 'self'", `${rotulo}: connect-src deve ser apenas 'self'`);
  assert.doesNotMatch(csp, /open-meteo|ipapi/i, `${rotulo}: CSP não pode citar open-meteo ou ipapi`);
  assert.ok(!/unsafe-inline/.test(csp), 'CSP sem unsafe-inline (Onda 9)');
  assert.notEqual(h['access-control-allow-origin'], '*', `${rotulo}: CORS aberto`);
}

test('cabeçalhos: no-store, CSP e proteções em API, estático, redirect e 401; sem CORS "*"', async () => {
  const l = await login('admin-a@teste.com');
  checaCabecalhosBase(l, 'POST /api/login');
  checaCabecalhosBase(await call('GET', '/api/auth/me', { token: l.body.token }), 'GET /api/auth/me');
  checaCabecalhosBase(await call('GET', '/api/members'), 'API 401');
  checaCabecalhosBase(await call('GET', '/login.html'), 'estático');
  checaCabecalhosBase(await call('GET', '/admin.html'), 'redirect');
  checaCabecalhosBase(await call('GET', '/nao-existe.html'), '404');
  const com = await call('GET', '/api/auth/me', { token: l.body.token, headers: { origin: 'https://evil.example' } });
  assert.equal(com.headers['access-control-allow-origin'], undefined);
  assert.match(String(com.headers.vary), /Origin/);

  const woff2 = await call('GET', '/assets/fonts/inter-latin-wght.woff2');
  assert.equal(woff2.status, 200);
  assert.equal(woff2.headers['cache-control'], 'public, max-age=2592000');
  const htmlPub = await call('GET', '/index.html');
  assert.match(String(htmlPub.headers['cache-control']), /no-store/);
  const jsPub = await call('GET', '/session.js');
  assert.equal(jsPub.headers['cache-control'], 'no-cache', 'JS revalida a cada uso (Onda 9)');
  assert.ok(jsPub.headers['etag'], 'JS tem ETag');
});

test('CORS: allowlist por ALLOWED_ORIGINS; origem fora da lista não recebe cabeçalhos; preflight responde 204', async () => {
  process.env.ALLOWED_ORIGINS = 'https://app.exemplo.com, https://outro.exemplo.com/';
  const ok = await call('OPTIONS', '/api/members', { headers: { origin: 'https://app.exemplo.com' } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers['access-control-allow-origin'], 'https://app.exemplo.com');
  assert.match(String(ok.headers.vary), /Origin/);
  const barrado = await call('OPTIONS', '/api/members', { headers: { origin: 'https://evil.example' } });
  assert.equal(barrado.headers['access-control-allow-origin'], undefined);
  assert.equal(barrado.headers['access-control-allow-methods'], undefined);
  const barra = await call('GET', '/api/auth/me', { headers: { origin: 'https://outro.exemplo.com' } });
  assert.equal(barra.headers['access-control-allow-origin'], 'https://outro.exemplo.com');
});

test('erros: JSON inválido vira 400 e falha interna não vaza stack/mensagem', async () => {
  const ruim = await call('POST', '/api/login', { body: '{nao-e-json', ip: novoIp() });
  assert.equal(ruim.status, 400);
  assert.equal(ruim.body.error, 'JSON inválido.');
  const enorme = await call('POST', '/api/login', { body: 'x'.repeat(1_100_000), ip: novoIp() });
  assert.equal(enorme.status, 413);
  const l = await login('admin-a@teste.com');
  assert.doesNotMatch(JSON.stringify(l.body), /stack|at Object/);
});

// ══════════════════════════════════════════════════════════════════════════
// 5. RATE LIMITING
// ══════════════════════════════════════════════════════════════════════════
test('rate limit do login: 5 falhas por IP+e-mail, depois 429 com Retry-After (inclusive com a senha certa)', async () => {
  const ip = novoIp();
  for (let i = 0; i < 5; i += 1) {
    const r = await call('POST', '/api/login', { body: { email: 'admin-a@teste.com', password: 'errada' }, ip });
    assert.equal(r.status, 401);
  }
  const bloqueada = await call('POST', '/api/login', { body: { email: 'admin-a@teste.com', password: 'errada' }, ip });
  assert.equal(bloqueada.status, 429);
  assert.ok(Number(bloqueada.headers['retry-after']) > 0);
  const certa = await call('POST', '/api/login', { body: { email: 'admin-a@teste.com', password: SENHA }, ip });
  assert.equal(certa.status, 429, 'senha correta durante o bloqueio não pode passar');
  // outro e-mail e outro IP não são afetados
  assert.equal((await call('POST', '/api/login', { body: { email: 'admin-b@teste.com', password: SENHA }, ip })).status, 200);
  assert.equal((await call('POST', '/api/login', { body: { email: 'admin-a@teste.com', password: SENHA }, ip: novoIp() })).status, 200);
});

test('borda: login com sucesso zera o contador; X-Forwarded-For só vale com TRUST_PROXY', async () => {
  const ip = novoIp();
  for (let i = 0; i < 4; i += 1) await call('POST', '/api/login', { body: { email: 'admin-a@teste.com', password: 'errada' }, ip });
  assert.equal((await call('POST', '/api/login', { body: { email: 'admin-a@teste.com', password: SENHA }, ip })).status, 200);
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await call('POST', '/api/login', { body: { email: 'admin-a@teste.com', password: 'errada' }, ip })).status, 401);
  }
  assert.equal((await call('POST', '/api/login', { body: { email: 'admin-a@teste.com', password: 'errada' }, ip })).status, 429);

  const req = { socket: { remoteAddress: '1.1.1.1' }, headers: { 'x-forwarded-for': '9.9.9.9, 2.2.2.2' } };
  assert.equal(security.clientIp(req, {}), '1.1.1.1', 'sem TRUST_PROXY usa o socket');
  assert.equal(security.clientIp(req, { TRUST_PROXY: '1' }), '2.2.2.2', 'com 1 proxy: último IP do XFF (o anterior é forjável)');
  assert.equal(security.clientIp(req, { TRUST_PROXY: '2' }), '9.9.9.9');
});

test('rate limit de leads: 10 por IP em 10 min, o 11º recebe 429', async () => {
  const ip = novoIp();
  const lead = {
    nome: 'Fulano da Silva',
    whatsapp: '(00) 90000-0000',
    email: 'fulano@academia.com',
    situacao_negocio: 'Já está em funcionamento',
    tamanho_alunos: 'Até 200 alunos',
    modalidades: ['Musculação'],
    objetivo: 'Gestão financeira & redução de churn',
    consentimento_lgpd: true,
    metadata: {}
  };
  for (let i = 0; i < 10; i += 1) {
    const r = await call('POST', '/api/leads/capturar', { body: lead, ip });
    assert.equal(r.status, 201, `envio ${i + 1}`);
  }
  const barrado = await call('POST', '/api/leads/capturar', { body: lead, ip });
  assert.equal(barrado.status, 429);
  assert.ok(barrado.headers['retry-after']);
  assert.equal((await call('POST', '/api/leads/capturar', { body: lead, ip: novoIp() })).status, 201);
  assert.equal((await call('POST', '/api/leads/capturar', { body: { answers: {} }, ip: novoIp() })).status, 400);
});

test('limiter: janela expira com relógio injetado e a memória é limitada', () => {
  let t = 1000;
  const lim = security.createRateLimiter({ max: 2, windowMs: 1000, now: () => t, maxKeys: 3 });
  lim.record('a'); lim.record('a');
  assert.equal(lim.peek('a').blocked, true);
  assert.equal(lim.peek('a').retryAfterSec, 1);
  t += 1001;
  assert.equal(lim.peek('a').blocked, false);
  for (const k of ['k1', 'k2', 'k3', 'k4', 'k5']) lim.record(k);
  assert.ok(lim.size() <= 3);
});

// ══════════════════════════════════════════════════════════════════════════
// 6. MULTI-TENANT (IDOR) E RBAC
// ══════════════════════════════════════════════════════════════════════════
test('IDOR: admin da academia A não lê, edita nem apaga recursos da academia B', async () => {
  const tA = (await login('admin-a@teste.com')).body.token;

  // listas só trazem dados de A
  const membros = await call('GET', '/api/members', { token: tA });
  assert.ok(membros.body.every(m => m.academyId === ctx.A));
  assert.ok(!membros.body.some(m => m.id === ctx.alunoB.id));
  const equips = await call('GET', '/api/equipamentos', { token: tA });
  assert.deepEqual(equips.body.map(e => e.id), [ctx.equipA.id]);
  assert.equal((await call('GET', '/api/announcements', { token: tA })).body.some(a => a.id === ctx.avisoB.id), false);
  assert.equal((await call('GET', '/api/tasks', { token: tA })).body.some(t => t.id === ctx.tarefaB.id), false);
  assert.equal((await call('GET', '/api/despesas', { token: tA })).body.some(d => d.id === ctx.despesaB.id), false);

  // editar/apagar por id de outra academia
  assert.equal((await call('PUT', `/api/members/${ctx.alunoB.id}`, { token: tA, body: { status: 'Inativo' } })).status, 403);
  assert.equal((await call('DELETE', `/api/members/${ctx.alunoB.id}`, { token: tA })).status, 403);
  assert.equal((await call('PUT', `/api/tasks/${ctx.tarefaB.id}`, { token: tA, body: { status: 'Concluída' } })).status, 404);
  await call('PUT', `/api/equipamentos/${ctx.equipB.id}`, { token: tA, body: { status: 'Quebrado' } });
  await call('DELETE', `/api/equipamentos/${ctx.equipB.id}`, { token: tA });
  await call('DELETE', `/api/announcements/${ctx.avisoB.id}`, { token: tA });
  await call('DELETE', `/api/tasks/${ctx.tarefaB.id}`, { token: tA });
  await call('DELETE', `/api/despesas/${ctx.despesaB.id}`, { token: tA });

  // estado real da academia B permanece intacto
  assert.equal((await db.getMemberById(ctx.alunoB.id)).status, 'Ativo');
  const equipB = (await db.getEquipamentos(ctx.B)).find(e => e.id === ctx.equipB.id);
  assert.ok(equipB && equipB.status === 'Operacional');
  assert.ok((await db.getAnnouncements(ctx.B)).some(a => a.id === ctx.avisoB.id));
  assert.equal((await db.getTasks(ctx.B)).find(t => t.id === ctx.tarefaB.id).status, 'Pendente');
  assert.ok((await db.listarDespesas(ctx.B)).some(d => d.id === ctx.despesaB.id));
});

test('feliz: o admin edita e apaga recursos da PRÓPRIA academia', async () => {
  const tA = (await login('admin-a@teste.com')).body.token;
  const criado = await call('POST', '/api/members', { token: tA, body: { name: 'Novo Aluno', email: 'novo@teste.com' } });
  assert.equal(criado.status, 201);
  assert.equal(criado.body.academyId, ctx.A);
  const alterado = await call('PUT', `/api/members/${criado.body.id}`, { token: tA, body: { status: 'Pendente' } });
  assert.equal(alterado.status, 200);
  assert.equal(alterado.body.status, 'Pendente');
  assert.equal((await call('DELETE', `/api/members/${criado.body.id}`, { token: tA })).status, 200);
  assert.equal(await db.getMemberById(criado.body.id), null);
  assert.equal((await call('POST', '/api/members', { token: tA, body: { name: '' } })).status, 400);
});

test('reservas removidas (B3): rotas /api/reservas respondem 404 para admin e aluno', async () => {
  const tAluno = (await login('aluno-a@teste.com')).body.token;
  const tAdmin = (await login('admin-a@teste.com')).body.token;
  assert.equal((await call('GET', '/api/reservas', { token: tAluno })).status, 404);
  assert.equal((await call('POST', '/api/reservas', { token: tAluno, body: {} })).status, 404);
  assert.equal((await call('DELETE', '/api/reservas/1', { token: tAdmin })).status, 404);
});

test('RBAC: aluno não acessa rotas de admin/superadmin, mas lê avisos e o próprio resumo', async () => {
  const tAluno = (await login('aluno-a@teste.com')).body.token;
  const proibidas = [
    ['GET', '/api/members'], ['POST', '/api/members'], ['DELETE', `/api/members/${ctx.alunoA.id}`],
    ['POST', '/api/announcements'], ['GET', '/api/tasks'], ['GET', '/api/financeiro'], ['PUT', '/api/financeiro'],
    ['GET', '/api/despesas'], ['POST', '/api/despesas'], ['GET', '/api/dashboard'], ['GET', '/api/catraca/status'],
    ['GET', '/api/catraca/estatisticas'], ['POST', '/api/equipamentos'], ['DELETE', `/api/equipamentos/${ctx.equipA.id}`],
    ['GET', '/api/superadmin/academies'], ['POST', '/api/superadmin/academies'], ['DELETE', `/api/superadmin/academies/${ctx.B}`]
  ];
  for (const [metodo, rota] of proibidas) {
    const r = await call(metodo, rota, { token: tAluno, body: {} });
    assert.equal(r.status, 403, `${metodo} ${rota} deveria dar 403 ao aluno (veio ${r.status})`);
  }
  assert.equal((await call('GET', '/api/announcements', { token: tAluno })).status, 200);
  assert.equal((await call('GET', '/api/aluno/resumo', { token: tAluno })).status, 200);
  assert.equal((await call('GET', '/api/leads', { token: tAluno })).body.length, 0);
});

test('RBAC: admin não usa rotas de aluno/superadmin; funcionário lê e edita mas não cria nem apaga', async () => {
  const tAdmin = (await login('admin-a@teste.com')).body.token;
  assert.equal((await call('GET', '/api/aluno/resumo', { token: tAdmin })).status, 403);
  assert.equal((await call('GET', '/api/superadmin/academies', { token: tAdmin })).status, 403);
  assert.equal((await call('PUT', `/api/superadmin/academies/${ctx.A}`, { token: tAdmin, body: { status: 'Suspensa' } })).status, 403);
  assert.equal((await call('PUT', '/api/leads/x', { token: tAdmin, body: { status: 'novo' } })).status, 403);

  const tFunc = (await login('func-a@teste.com')).body.token;
  assert.equal((await call('GET', '/api/members', { token: tFunc })).status, 200);
  assert.equal((await call('PUT', `/api/members/${ctx.alunoA.id}`, { token: tFunc, body: { status: 'Inativo' } })).status, 403);
  assert.equal((await call('POST', '/api/members', { token: tFunc, body: { name: 'X', email: 'x@x.com' } })).status, 403);
  assert.equal((await call('DELETE', `/api/members/${ctx.alunoA.id}`, { token: tFunc })).status, 403);
  assert.equal((await call('GET', '/api/financeiro', { token: tFunc })).status, 403);
  assert.equal((await call('GET', '/api/equipamentos', { token: tFunc })).status, 200);
});

test('superadmin: gerencia academias, mas sem academia na sessão não lê dados de tenants; status inválido é 400', async () => {
  const m = await call('POST', '/api/login', { body: { email: 'mestre@teste.com', password: 'mestre-12345' }, ip: novoIp() });
  assert.equal(m.status, 200);
  const tM = m.body.token;
  const academias = await call('GET', '/api/superadmin/academies', { token: tM });
  assert.equal(academias.status, 200);
  assert.ok(academias.body.length >= 2);
  for (const rota of ['/api/members', '/api/equipamentos', '/api/dashboard', '/api/financeiro', '/api/despesas', '/api/catraca/status', '/api/tasks']) {
    const r = await call('GET', rota, { token: tM });
    assert.equal(r.status, 403, `${rota} deveria negar o superadmin sem academia`);
  }
  assert.equal((await call('PUT', `/api/superadmin/academies/${ctx.B}`, { token: tM, body: { status: 'qualquer-coisa' } })).status, 400);
  assert.equal((await call('PUT', '/api/leads/x', { token: tM, body: { status: 'invalido' } })).status, 400);
  assert.equal((await call('GET', '/api/rota-inexistente', { token: tM })).status, 404);
});

test('borda: caminho com byte nulo ou traversal não vaza arquivos', async () => {
  assert.equal((await call('GET', '/%00.html')).status, 400);
  const trav = await call('GET', '/..%2f..%2fbackend%2fauth.js');
  assert.ok([403, 404].includes(trav.status));
  assert.doesNotMatch(String(trav.raw), /JWT_SECRET/);
});

// ══════════════════════════════════════════════════════════════════════════
// 7. FRONTEND (análise estática): sessão por aba, sem atalho de demo, handlers seguros
// ══════════════════════════════════════════════════════════════════════════
const PUBLIC = path.join(__dirname, '..', 'frontend', 'public');
const arquivosFront = () => fs.readdirSync(PUBLIC).filter(f => /\.(js|html)$/.test(f));
const ler = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');

test('frontend: nenhuma chave de sessão é gravada/lida em localStorage', () => {
  const chaves = /localStorage\.(?:get|set|remove)Item\(\s*['"`]fit_(?:token|role|is_demo|academy_id|academy_name|user_name|user_id|ultima_presenca_msg|last_presenca)['"`]/;
  for (const f of arquivosFront()) {
    assert.ok(!chaves.test(ler(f)), `${f} usa localStorage para dados de sessão`);
  }
  // o único lugar que toca nessas chaves no localStorage é a limpeza de legado em session.js
  assert.match(ler('session.js'), /purgeLegacy/);
  assert.match(ler('session.js'), /sessionStorage/);
});

test('frontend: atalho de modo demo removido (sem demo_token_fitgesty, sem entrarModoDemo, sem aceitar fit_is_demo)', () => {
  for (const f of arquivosFront()) {
    const src = ler(f);
    assert.ok(!src.includes('demo_token_fitgesty'), `${f} ainda cita demo_token_fitgesty`);
    assert.ok(!src.includes('entrarModoDemo'), `${f} ainda cita entrarModoDemo`);
  }
  assert.ok(!/fit_is_demo/.test(ler('auth-guard.js')));
  assert.match(ler('index.html'), /Agendar demonstração grátis/);
});

test('frontend: páginas protegidas carregam session.js antes do guard, ocultas até validar; guard revalida no bfcache', () => {
  for (const f of ['admin.html', 'aluno.html', 'superadmin.html', 'funcionario.html']) {
    const html = ler(f);
    const iStyle = html.indexOf('id="fg-guard-style"');
    const iSession = html.indexOf('<script src="session.js"></script>');
    const iGuard = html.indexOf('<script src="auth-guard.js"></script>');
    assert.ok(iStyle > -1 && iSession > iStyle && iGuard > iSession, `${f}: ordem style -> session.js -> auth-guard.js`);
    assert.match(html, /<link rel="stylesheet" href="fg-guard.css" id="fg-guard-style">/);
    assert.match(ler('fg-guard.css'), /html\{visibility:hidden\}/);
  }
  const guard = ler('auth-guard.js');
  assert.match(guard, /\/api\/auth\/me/);
  assert.match(guard, /pageshow/);
  assert.match(guard, /event\.persisted/);
  assert.match(guard, /visibility = 'hidden'/);
});

test('frontend: logout das páginas chama FG.logout (POST /api/logout) e login grava via FG.session', () => {
  assert.match(ler('session.js'), /fetch\('\/api\/logout'/);
  assert.match(ler('admin.js'), /FG\.logout\(/);
  assert.match(ler('aluno-navegacao.js'), /FG\.logout\(/);
  assert.match(ler('superadmin-page.js'), /FG\.logout\(/);
  assert.match(ler('funcionario.js'), /FG\.logout\(/);
  assert.match(ler('login-page.js'), /FG\.session\.save\(data\)/);
});

test('XSS: valores de data-arg passam por escapeHtml (ou são numéricos)', () => {
  // app.js é legado morto (nenhum HTML o carrega) e nem usa sessão; fica fora da varredura.
  const referenciado = arquivosFront().some(f => f.endsWith('.html') && ler(f).includes('src="app.js"'));
  assert.equal(referenciado, false, 'app.js voltou a ser carregado: precisa entrar na varredura de XSS');
  // Onda 9: ações não usam mais handlers inline; o valor vai em data-arg, sempre escapado para atributo.
  const inseguro = /data-arg\d?="\$\{(?!escapeHtml\(|idx\}|diasRenovar\})/;
  for (const f of arquivosFront().filter(n => n !== 'app.js')) {
    assert.ok(!inseguro.test(ler(f)), `${f} põe valor cru em data-arg`);
  }
  // escapeHtml neutraliza quebra de atributo
  const fgSrc = ler('session.js');
  const sandbox = { window: {}, sessionStorage: {}, localStorage: {} };
  new Function('window', 'sessionStorage', 'localStorage', fgSrc)(sandbox.window, sandbox.sessionStorage, sandbox.localStorage);
  const seguro = sandbox.window.FG.escapeHtml(`x'); alert(1); ('"<b>`);
  assert.ok(!seguro.includes('"') && !seguro.includes("'") && !seguro.includes('<'), 'escapeHtml deixou caractere de quebra de atributo');
});

test('frontend: lead-bot define escapeHtml (confirmação do lead não pode quebrar depois de salvar)', () => {
  const bot = ler('lead-bot.js');
  assert.match(bot, /function escapeHtml\(/);
  assert.match(bot, /Solicitação confirmada com sucesso/);
});

// ══════════════════════════════════════════════════════════════════════════
// 8. AUTH-GUARD executado de verdade (vm com DOM mínimo simulado)
// ══════════════════════════════════════════════════════════════════════════
const vm = require('node:vm');

function rodarGuard({ pathname = '/admin.html', session = {}, meResponse = { ok: true, status: 200, body: { role: 'admin', id: 'u1' } } } = {}) {
  const store = new Map(Object.entries(session));
  const local = new Map([['fit_token', 'legado'], ['fit_theme', 'dark']]);
  const mkStorage = (m) => ({
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k)
  });
  const estado = { redirect: null, fetches: [], listeners: {} };
  const root = { style: { visibility: '' } };
  const win = {
    location: { pathname, search: '', replace: (u) => { estado.redirect = u; } },
    history: { replaceState() {} },
    sessionStorage: mkStorage(store),
    localStorage: mkStorage(local),
    addEventListener: (ev, fn) => { estado.listeners[ev] = fn; }
  };
  const fetchSim = (url, opts) => {
    estado.fetches.push({ url, headers: opts.headers });
    return Promise.resolve({ ok: meResponse.ok, status: meResponse.status, json: () => Promise.resolve(meResponse.body) });
  };
  const sandbox = { window: win, document: { documentElement: root, title: 't' }, fetch: fetchSim, setTimeout, Promise };
  win.window = win;
  vm.createContext(sandbox);
  for (const f of ['session.js', 'auth-guard.js']) vm.runInContext(ler(f), sandbox, { filename: f });
  return { estado, root, store, local, win, sandbox };
}
const aguardar = () => new Promise(r => setImmediate(r));

test('guard: aba nova (sessionStorage vazio) NÃO revela a página e vai para /login.html sem chamar a API', async () => {
  const g = rodarGuard({ session: {} });
  await aguardar();
  assert.equal(g.estado.redirect, '/login.html');
  assert.equal(g.root.style.visibility, 'hidden');
  assert.equal(g.estado.fetches.length, 0);
  assert.equal(g.local.has('fit_token'), false, 'chave legada de sessão no localStorage deve ser removida');
  assert.equal(g.local.get('fit_theme'), 'dark', 'dados que não são de sessão ficam intactos');
});

test('guard: só revela depois de /api/auth/me OK com o Bearer da aba e perfil compatível', async () => {
  const g = rodarGuard({ session: { fit_token: 'tok-da-aba', fit_role: 'admin' } });
  assert.equal(g.root.style.visibility, 'hidden', 'oculto enquanto valida');
  await aguardar(); await aguardar();
  assert.equal(g.estado.fetches[0].url, '/api/auth/me');
  assert.equal(g.estado.fetches[0].headers.Authorization, 'Bearer tok-da-aba');
  assert.equal(g.root.style.visibility, 'visible');
  assert.equal(g.estado.redirect, null);
});

test('guard: perfil errado, 401 do servidor ou sessão de demo derrubam a sessão e redirecionam', async () => {
  const errado = rodarGuard({ session: { fit_token: 't', fit_role: 'aluno' } });
  await aguardar();
  assert.equal(errado.estado.redirect, '/login.html');
  assert.equal(errado.store.has('fit_token'), false);

  const expirada = rodarGuard({ session: { fit_token: 't', fit_role: 'admin' }, meResponse: { ok: false, status: 401, body: {} } });
  await aguardar(); await aguardar();
  assert.equal(expirada.estado.redirect, '/login.html');
  assert.equal(expirada.root.style.visibility, 'hidden');
  assert.equal(expirada.store.has('fit_token'), false);

  const demo = rodarGuard({ session: { fit_token: 'demo_token_fitgesty', fit_role: 'admin' }, meResponse: { ok: true, status: 200, body: { role: 'admin', isDemo: true } } });
  await aguardar(); await aguardar();
  assert.equal(demo.estado.redirect, '/login.html');

  const forjada = rodarGuard({ session: { fit_token: 't', fit_role: 'admin' }, meResponse: { ok: true, status: 200, body: { role: 'aluno' } } });
  await aguardar(); await aguardar();
  assert.equal(forjada.estado.redirect, '/login.html', 'role forjado no storage não vale: o servidor decide');
});

test('guard: pageshow com persisted (bfcache) oculta e revalida; sem persisted não faz nada', async () => {
  const g = rodarGuard({ session: { fit_token: 't', fit_role: 'admin' } });
  await aguardar(); await aguardar();
  assert.equal(g.estado.fetches.length, 1);
  assert.equal(g.root.style.visibility, 'visible');

  g.estado.listeners.pageshow({ persisted: false });
  assert.equal(g.estado.fetches.length, 1);

  g.sandbox.window.sessionStorage.removeItem('fit_token'); // logout em outra aba/histórico
  g.estado.listeners.pageshow({ persisted: true });
  await aguardar();
  assert.equal(g.estado.redirect, '/login.html');
});
