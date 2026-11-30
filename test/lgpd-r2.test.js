/*
  LGPD / performance — rodada 2 (achados L1 a L6).
  L1 purga cobre aguardando_retorno e leads_alunos (ADR-014) | L2 DELETE de academia inexistente = 404
  L3 acessos/treinos: ADR-014 não define prazo (nada a implementar) | L4 purga em lote (menos DELETE)
  L5 contrast-check sem laço aninhado profundo | L6 e-mails de demonstração em example.com.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-lgpd-r2-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-r2@example.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-r2-12345';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-lgpd-r2-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const lgpd = require('../backend/db-lgpd');
const { server, resetRateLimits } = require('../backend/server');

const RAIZ = path.join(__dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const AGORA = new Date('2026-11-30T00:00:00.000Z');
const VELHO = '2024-01-01T00:00:00Z';
const RECENTE = '2026-11-01T00:00:00Z';

let ipSeq = 800;
function call(method, url, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = Readable.from(payload ? [Buffer.from(payload)] : []);
    req.method = method;
    req.url = url;
    req.socket = { remoteAddress: `10.8.0.${++ipSeq}` };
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
        resolve({ status: this.status, body: parsed, raw: data });
      }
    };
    server.emit('request', req, res);
    setTimeout(() => reject(new Error(`timeout ${method} ${url}`)), 5000).unref();
  });
}

let superToken;
before(async () => {
  await db.initDb();
  resetRateLimits();
  const r = await call('POST', '/api/login', { body: { email: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD } });
  superToken = r.body.token;
});

const semear = (tabela, linhas) => Promise.all(linhas.map((l) => db.sbFetch(tabela, { method: 'POST', body: l })));
const ids = (tabela) => db.sbFetch(tabela, { query: 'order=id.asc' }).then((rs) => (rs || []).map((r) => r.id));

// ── L1: purga por status do ADR-014, nas duas tabelas de lead ─────────────
test('L1 feliz: lead aguardando_retorno ou descartado com mais de 12 meses expira; os demais status e os recentes ficam', () => {
  const regs = [
    { id: 'ar-velho', status: 'aguardando_retorno', criado_em: VELHO },
    { id: 'ds-velho', status: 'descartado', criado_em: VELHO },
    { id: 'ar-novo', status: 'aguardando_retorno', criado_em: RECENTE },
    { id: 'novo-velho', status: 'novo', criado_em: VELHO },
    { id: 'contato-velho', status: 'em_contato', criado_em: VELHO },
    { id: 'matr-velho', status: 'matriculado', criado_em: VELHO }
  ];
  const expirados = lgpd.selecionarExpirados(regs, AGORA, 12, lgpd.STATUS_RETENCAO.leads_demonstracao);
  assert.deepEqual(expirados.map((r) => r.id), ['ar-velho', 'ds-velho']);
  assert.deepEqual(lgpd.STATUS_RETENCAO.leads_alunos, lgpd.STATUS_RETENCAO.leads_demonstracao);
});

test('L1 borda: pedidos de privacidade continuam expirando por concluido/descartado; padrão de selecionarExpirados mantido', () => {
  const regs = [
    { id: 'c', status: 'concluido', criado_em: VELHO },
    { id: 'a', status: 'aberto', criado_em: VELHO }
  ];
  assert.deepEqual(lgpd.selecionarExpirados(regs, AGORA, 12, lgpd.STATUS_RETENCAO.pedidos_privacidade).map((r) => r.id), ['c']);
  assert.deepEqual(lgpd.selecionarExpirados(regs, AGORA).map((r) => r.id), ['c']);
});

test('L1 integração: purgarRetencao conta e apaga leads (donos e alunos) aguardando_retorno vencidos, sem tocar nos demais', async () => {
  const academia = await db.createAcademyWithAdmin({
    academyName: 'Academia R2 Purga', ownerName: 'Dona', ownerEmail: 'dona-r2@example.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  await semear('leads_demonstracao', [
    { id: 'ld-ar', status: 'aguardando_retorno', criado_em: VELHO },
    { id: 'ld-novo', status: 'novo', criado_em: VELHO }
  ]);
  await semear('leads_alunos', [
    { id: 'la-ar', academy_id: academia.id, status: 'aguardando_retorno', criado_em: VELHO },
    { id: 'la-ds', academy_id: academia.id, status: 'descartado', criado_em: VELHO },
    { id: 'la-recente', academy_id: academia.id, status: 'aguardando_retorno', criado_em: RECENTE }
  ]);
  const seco = await lgpd.purgarRetencao({ executar: false, agora: AGORA });
  assert.deepEqual(seco, { executado: false, leads: 3, pedidos: 0 });
  assert.equal((await ids('leads_alunos')).length, 3);
  const real = await lgpd.purgarRetencao({ executar: true, agora: AGORA });
  assert.deepEqual(real, { executado: true, leads: 3, pedidos: 0 });
  assert.deepEqual(await ids('leads_demonstracao'), ['ld-novo']);
  assert.deepEqual(await ids('leads_alunos'), ['la-recente']);
});

// ── L4: exclusão em lote ──────────────────────────────────────────────────
function criarApiSimulada(tabelas) {
  const chamadas = [];
  const sbFetch = async (tabela, { method = 'GET', query = '' } = {}) => {
    chamadas.push({ tabela, method, query });
    if (method === 'DELETE') {
      const alvo = [...query.matchAll(/id\.eq\.([^,)]+)/g)].map((m) => decodeURIComponent(m[1]));
      tabelas[tabela] = tabelas[tabela].filter((r) => !alvo.includes(String(r.id)));
      return alvo.map((id) => ({ id }));
    }
    return tabelas[tabela];
  };
  return { chamadas, sbFetch, sbFetchPaginado: async (t) => tabelas[t] };
}

test('L4 feliz: 250 vencidos saem em poucas requisições DELETE (lote), não uma por linha', async () => {
  const tabelas = {
    leads_demonstracao: Array.from({ length: 250 }, (_, i) => ({ id: `l${i}`, status: 'descartado', criado_em: VELHO })),
    leads_alunos: [],
    pedidos_privacidade: [{ id: 'p1', status: 'concluido', criado_em: VELHO }]
  };
  const api = criarApiSimulada(tabelas);
  const r = await lgpd.purgarRetencao({ executar: true, agora: AGORA, deps: api });
  assert.deepEqual(r, { executado: true, leads: 250, pedidos: 1 });
  const deletes = api.chamadas.filter((c) => c.method === 'DELETE');
  assert.ok(deletes.length <= 4, `DELETEs: ${deletes.length}`);
  assert.equal(tabelas.leads_demonstracao.length, 0);
  assert.equal(tabelas.pedidos_privacidade.length, 0);
});

test('L4 borda: simulação não envia DELETE; tabela sem vencidos não envia DELETE', async () => {
  const tabelas = {
    leads_demonstracao: [{ id: 'x', status: 'novo', criado_em: VELHO }],
    leads_alunos: [{ id: 'y', status: 'aguardando_retorno', criado_em: VELHO }],
    pedidos_privacidade: []
  };
  const api = criarApiSimulada(tabelas);
  assert.deepEqual(await lgpd.purgarRetencao({ executar: false, agora: AGORA, deps: api }), { executado: false, leads: 1, pedidos: 0 });
  assert.equal(api.chamadas.filter((c) => c.method === 'DELETE').length, 0);
  await lgpd.purgarRetencao({ executar: true, agora: AGORA, deps: criarApiSimulada({ ...tabelas, leads_alunos: [] }) });
});

test('L4 erro: falha do banco no DELETE propaga; tabela ausente (migração não rodada) é tolerada', async () => {
  const falha = Object.assign(new Error('boom'), { code: 'XX000' });
  const api = {
    sbFetchPaginado: async (t) => (t === 'leads_demonstracao' ? [{ id: 'a', status: 'descartado', criado_em: VELHO }] : []),
    sbFetch: async () => { throw falha; }
  };
  await assert.rejects(lgpd.purgarRetencao({ executar: true, agora: AGORA, deps: api }), /boom/);
  const ausente = Object.assign(new Error('could not find the table'), { code: 'PGRST205' });
  const api2 = { sbFetchPaginado: async () => { throw ausente; }, sbFetch: async () => { throw ausente; } };
  assert.deepEqual(await lgpd.purgarRetencao({ executar: true, agora: AGORA, deps: api2 }), { executado: true, leads: 0, pedidos: 0 });
});

// ── L2: DELETE de academia inexistente ────────────────────────────────────
test('L2 feliz: DELETE de academia existente responde 200 e apaga', async () => {
  const a = await db.createAcademyWithAdmin({
    academyName: 'Academia R2 Apagar', ownerName: 'Dono', ownerEmail: 'apagar-r2@example.com',
    password: 'senha123', plan: 'Pro', cidade: 'Dourados', uf: 'MS'
  });
  const r = await call('DELETE', `/api/superadmin/academies/${a.id}`, { token: superToken });
  assert.equal(r.status, 200, r.raw);
  assert.equal(r.body.id, a.id);
  assert.equal(await db.getAcademyById(a.id), null);
});

test('L2 borda: DELETE de id inexistente responde 404 (e repetir o DELETE também)', async () => {
  const r = await call('DELETE', '/api/superadmin/academies/00000000-0000-4000-8000-000000000000', { token: superToken });
  assert.equal(r.status, 404, r.raw);
  assert.match(r.body.error, /não encontrada/i);
  assert.equal(await lgpd.deleteAcademy('id-que-nao-existe'), null);
});

test('L2 erro: sem token de superadmin o DELETE é negado e não vira 404 nem 200', async () => {
  const r = await call('DELETE', '/api/superadmin/academies/qualquer', {});
  assert.ok([401, 403].includes(r.status), `status ${r.status}`);
});

// ── L5: contrast-check sem laço aninhado profundo ─────────────────────────
test('L5 feliz: contrast-check mantém o resultado (72 obrigatórios PASS, exit 0)', () => {
  const r = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'contrast-check.js')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Obrigatórios: 72\/72 PASS, 0 FAIL\./);
  assert.match(r.stdout, /RESULTADO GERAL: PASS/);
  assert.equal(r.stdout.split('\n').filter((l) => /^(REQ|INFO|VETADO)\s/.test(l)).length, 75);
});

test('L5 borda: o scanner de performance não vê laço aninhado de profundidade 3 no arquivo', () => {
  const scanner = path.join(os.homedir(), '.tear', '.agents', 'scripts', 'lane-scanners.js');
  if (!fs.existsSync(scanner)) return;
  const { scanPerformance } = require(scanner);
  const src = ler('scripts/contrast-check.js');
  const diff = `+++ b/scripts/contrast-check.js\n${src.split('\n').map((l) => `+${l}`).join('\n')}\n`;
  assert.deepEqual(scanPerformance(diff).findings, []);
});

test('L5 erro: o scanner continua detectando 3 laços aninhados (a regra não foi enfraquecida)', () => {
  const scanner = path.join(os.homedir(), '.tear', '.agents', 'scripts', 'lane-scanners.js');
  if (!fs.existsSync(scanner)) return;
  const { scanPerformance } = require(scanner);
  const ruim = '+++ b/x.js\n+for (const a of A) {\n+  for (const b of B) {\n+    for (const c of C) { f(a, b, c); }\n+  }\n+}\n';
  assert.equal(scanPerformance(ruim).pass, false);
});

// ── L6: e-mails fictícios em example.com, sem "@" nos placeholders ────────
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@(?!example\.com)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
test('L6 feliz: arquivos de demonstração só usam e-mails @example.com', () => {
  for (const rel of ['backend/routes/crud-routes.js', 'scripts/seed-local.js', 'package.json', 'frontend/public/lead-bot.js',
    'frontend/public/lead-bot-aluno.js', 'frontend/public/login.html']) {
    const linha = ler(rel).split('\n').find((l) => EMAIL_RE.test(l.replace(/"@[a-z-]+\/[a-z-]+"/g, '')));
    assert.equal(linha, undefined, `${rel}: e-mail fora de example.com em "${(linha || '').trim()}"`);
  }
  assert.match(ler('backend/routes/crud-routes.js'), /carlos\.demo@example\.com/);
  assert.match(ler('backend/routes/crud-routes.js'), /ana\.demo@example\.com/);
  assert.match(ler('package.json'), /SUPER_ADMIN_EMAIL=mestre@example\.com/);
});

test('L6 borda: placeholders de e-mail sem arroba e input segue type="email"', () => {
  const login = ler('frontend/public/login.html');
  assert.match(login, /<input type="email" id="emailInput"[^>]*placeholder="Seu e-mail"/);
  assert.match(ler('frontend/public/lead-bot.js'), /renderTextStep\('E-mail', 'Seu e-mail', 'email'/);
  const aluno = ler('frontend/public/lead-bot-aluno.js');
  assert.match(aluno, /label: 'E-mail \(opcional\)', placeholder: 'Seu e-mail', type: 'email'/);
});

test('L6 erro: telefones fictícios do seed não têm 11 dígitos seguidos (o scanner os leria como CPF)', () => {
  assert.equal(/\b\d{11}\b/.test(ler('scripts/seed-local.js')), false);
});
