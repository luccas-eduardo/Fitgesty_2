/*
  Onda 10 — Parte B (B4, B5, B6, B7): Testes TDD (feliz, borda, erro).
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-onda10-b4-b7-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-b47@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-b47-12345';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-o10-b47-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

const PUB = path.join(__dirname, '..', 'frontend', 'public');
const lerFront = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

let ipSeq = 500;
const novoIp = () => `10.12.0.${++ipSeq}`;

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

let acad, tokenDono, tokenAluno1, aluno1, tokenAluno2;

before(async () => {
  await db.initDb();
  resetRateLimits();
  acad = await db.createAcademyWithAdmin({
    academyName: 'Academia B47', ownerName: 'Dono B47', ownerEmail: 'dono-b47@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  tokenDono = (await call('POST', '/api/login', { body: { email: 'dono-b47@teste.com', password: 'senha123' } })).body.token;
  await db.salvarFinanceiroConfig(acad.id, {
    planos: [
      { id: 'mensal', nome: 'Mensal', preco: 135, dias: 30 },
      { id: 'vip', nome: 'VIP', preco: 250, dias: 60 }
    ]
  });

  aluno1 = await db.insertMemberWithLogin(acad.id, {
    name: 'João Perfil', email: 'joao-b47@teste.com', phone: '(00) 90000-0101',
    plan: 'VIP', status: 'Ativo', accessibilityNeeds: 'Nenhuma informada', password: 'senha123'
  });
  await db.insertMemberWithLogin(acad.id, {
    name: 'Outro Aluno', email: 'outro-b47@teste.com', phone: '(00) 90000-0202',
    plan: 'Mensal', status: 'Ativo', password: 'senha123'
  });
  tokenAluno1 = (await call('POST', '/api/login', { body: { email: 'joao-b47@teste.com', password: 'senha123' } })).body.token;
  tokenAluno2 = (await call('POST', '/api/login', { body: { email: 'outro-b47@teste.com', password: 'senha123' } })).body.token;
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  resetRateLimits();
});

test('B4: GET/PUT /api/aluno/perfil — lê mensalidade/vencimento, edita dados próprios e reflete no CRM do dono', async () => {
  assert.equal((await call('GET', '/api/aluno/perfil', { token: tokenDono })).status, 403);
  assert.equal((await call('GET', '/api/aluno/perfil')).status, 401);

  const p1 = await call('GET', '/api/aluno/perfil', { token: tokenAluno1 });
  assert.equal(p1.status, 200);
  assert.equal(p1.body.plan, 'VIP');
  assert.equal(p1.body.mensalidade, 250);
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(p1.body.vencimento));
  assert.equal(typeof p1.body.diasRestantes, 'number');

  // Erro: nome curto ou telefone inválido
  assert.equal((await call('PUT', '/api/aluno/perfil', { token: tokenAluno1, body: { name: 'A', phone: '00900000101' } })).status, 400);
  assert.equal((await call('PUT', '/api/aluno/perfil', { token: tokenAluno1, body: { name: 'João Novo', phone: '123' } })).status, 400);

  // Feliz + Borda: máscara normalizada e campos sensíveis (plan, status, email) ignorados
  const upd = await call('PUT', '/api/aluno/perfil', {
    token: tokenAluno1,
    body: {
      name: 'João Editado',
      phone: '(00) 90000-0999',
      accessibilityNeeds: 'Fonte ampliada',
      accessibilityConsent: true,
      plan: 'Grátis',
      status: 'Inativo',
      email: 'hack@teste.com'
    }
  });
  assert.equal(upd.status, 200);
  assert.equal(upd.body.name, 'João Editado');
  assert.equal(upd.body.phone, '00900000999');
  assert.equal(upd.body.accessibilityNeeds, 'Fonte ampliada');
  assert.equal(upd.body.plan, 'VIP');
  assert.equal(upd.body.status, 'Ativo');
  assert.equal(upd.body.email, 'joao-b47@teste.com');

  const crm = await call('GET', '/api/members', { token: tokenDono });
  const noCrm = crm.body.find(m => m.id === aluno1.id);
  assert.equal(noCrm.name, 'João Editado');
  assert.equal(noCrm.phone, '00900000999');
  assert.equal(noCrm.accessibilityNeeds, 'Fonte ampliada');
});

test('B5: /api/aluno/dashboard devolve diasAtivos dos últimos 35 dias e grade existe no HTML/JS', async () => {
  await db.registrarTreino({
    academyId: acad.id, alunoId: aluno1.id, alunoNome: 'João Editado',
    tipo: 'Treino A', minutos: 35, exercicios: [{ nome: 'Supino', series: '4x10' }]
  });
  const dash = await call('GET', '/api/aluno/dashboard', { token: tokenAluno1 });
  assert.equal(dash.status, 200);
  assert.ok(Array.isArray(dash.body.diasAtivos));
  assert.ok(dash.body.diasAtivos.length >= 1);

  const html = lerFront('aluno.html');
  assert.match(html, /id="cardFrequenciaAluno"/);
  assert.match(html, /aluno-treino\.js/);
  assert.match(html, /aluno-perfil\.js/);
});

test('B6: GET /api/aluno/treinos devolve histórico próprio com exercicios; HTML troca seção antiga por painel lateral; seed com 3 treinos do João', async () => {
  const tr = await call('POST', '/api/aluno/treinos', {
    token: tokenAluno1,
    body: {
      tipo: 'Treino B — Costas',
      minutos: 42,
      exercicios: [{ nome: 'Puxada frontal', series: '4x10' }, { nome: 'Remada baixa', series: '3x12' }],
      finalizarSaida: false
    }
  });
  assert.equal(tr.status, 201);
  assert.deepEqual(tr.body.treino.exercicios, [
    { nome: 'Puxada frontal', series: '4x10' },
    { nome: 'Remada baixa', series: '3x12' }
  ]);

  const hist1 = await call('GET', '/api/aluno/treinos?limit=30', { token: tokenAluno1 });
  assert.equal(hist1.status, 200);
  assert.ok(hist1.body.some(t => t.tipo === 'Treino B — Costas' && Array.isArray(t.exercicios) && t.exercicios.length === 2));

  const hist2 = await call('GET', '/api/aluno/treinos?limit=30', { token: tokenAluno2 });
  assert.equal(hist2.status, 200);
  assert.equal(hist2.body.length, 0, 'aluno 2 não vê treinos do aluno 1');

  assert.equal((await call('GET', '/api/aluno/treinos', { token: tokenDono })).status, 403);

  const html = lerFront('aluno.html');
  assert.doesNotMatch(html, /id="aluno-view-historico"/, 'seção antiga de histórico deve sair');
  assert.match(html, /id="drawerHistoricoTreinos"/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'docs', 'sql', '2026-11-30-treinos-exercicios.sql')));
});

test('B7: registrarTreino aceita de 1 a 300 min (rejeita 0 e 301) e front tem cronômetro + descanso + presença automática', async () => {
  assert.equal((await call('POST', '/api/aluno/treinos', {
    token: tokenAluno1,
    body: { tipo: 'Curto', minutos: 0, exercicios: [], finalizarSaida: false }
  })).status, 400);

  assert.equal((await call('POST', '/api/aluno/treinos', {
    token: tokenAluno1,
    body: { tipo: 'Longo', minutos: 301, exercicios: [], finalizarSaida: false }
  })).status, 400);

  const ok1 = await call('POST', '/api/aluno/treinos', {
    token: tokenAluno1,
    body: { tipo: 'Rápido 1 min', minutos: 1, exercicios: [{ nome: 'Prancha', series: '1x60s' }], finalizarSaida: false }
  });
  assert.equal(ok1.status, 201);
  assert.equal(ok1.body.treino.minutos, 1);

  const treinoJs = lerFront('aluno-treino.js');
  const html = lerFront('aluno.html');
  assert.match(html, /id="btnIniciarTreino"/);
  assert.match(treinoJs, /\/api\/catraca\/passagem/);
  assert.match(treinoJs, /clearInterval/);
  assert.match(treinoJs, /descansoLive/);
  assert.match(html, /aria-live/);
});
