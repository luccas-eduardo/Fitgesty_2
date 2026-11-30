/*
  Onda 10 — Parte A: Testes das correções da revisão em 4 lanes (TDD).
  Cobre cenários feliz, borda e erro para CODE-1..8, SECURITY-2..5, LGPD-1..3 e PERF-1..3.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-onda10-parte-a-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-o10a@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-o10a-12345';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-o10a-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { localFetch } = require('../backend/local-db');
const { server, resetRateLimits } = require('../backend/server');

const PUB = path.join(__dirname, '..', 'frontend', 'public');
const lerFront = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
// A camada de dados foi dividida em backend/db.js + backend/db-*.js: inspeciona o conjunto.
const lerBackendDb = () => fs.readdirSync(path.join(__dirname, '..', 'backend'))
  .filter((f) => /^db(-[a-z]+)?\.js$/.test(f))
  .map((f) => fs.readFileSync(path.join(__dirname, '..', 'backend', f), 'utf8'))
  .join('\n');

let ipSeq = 100;
const novoIp = () => `10.10.0.${++ipSeq}`;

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

let superToken, tokenDono, tokenFunc, tokenAluno, academiaA, alunoA;

before(async () => {
  await db.initDb();
  resetRateLimits();
  superToken = (await call('POST', '/api/login', {
    body: { email: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD }
  })).body.token;
  academiaA = await db.createAcademyWithAdmin({
    academyName: 'Academia Onda10 A', ownerName: 'Dono O10', ownerEmail: 'dono-o10@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  tokenDono = (await call('POST', '/api/login', { body: { email: 'dono-o10@teste.com', password: 'senha123' } })).body.token;
  alunoA = await db.insertMemberWithLogin(academiaA.id, {
    name: 'Aluno O10', email: 'aluno-o10@teste.com', plan: 'Mensal', status: 'Ativo', password: 'senha123'
  });
  tokenAluno = (await call('POST', '/api/login', { body: { email: 'aluno-o10@teste.com', password: 'senha123' } })).body.token;

  await localFetch('users', {
    method: 'POST',
    single: true,
    body: {
      id: 'func-o10-1', name: 'Func O10', email: 'func-o10@teste.com',
      password_hash: db.hashPassword('senha123'), role: 'funcionario',
      academy_id: academiaA.id, created_at: new Date().toISOString()
    }
  });
  tokenFunc = (await call('POST', '/api/login', { body: { email: 'func-o10@teste.com', password: 'senha123' } })).body.token;
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  resetRateLimits();
});

test('CODE-1: contrast-check lê o tema escuro real de design-tokens.css e passa em todos os pares', () => {
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'contrast-check.js')], { encoding: 'utf8' });
  assert.match(out, /RESULTADO GERAL: PASS/);
  assert.match(out, /escuro\s+fg-text × fg-bg\s+#F8FAFC\s+#0B1120/, 'tema escuro deve ler tokens escuros reais e não herdar #0F172A/#F3F7FC');
});

test('CODE-2: calcularProximasAcoes encontra equipamentos com status "Em manutenção"', async () => {
  const src = lerFront('admin-inicio.js');
  const sandbox = {
    window: {},
    document: { addEventListener() {}, getElementById: () => null },
    stateEquipamentos: [{ id: 'eq1', name: 'Esteira 1', status: 'Em manutenção' }],
    stateMembers: [],
    stateDespesas: []
  };
  sandbox.window.reqAdmin = async () => ({ disponivel: true, leads: [] });
  sandbox.window.obterVencimentoAluno = () => null;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  const res = await sandbox.window.calcularProximasAcoes();
  assert.ok(res.acoes.some(a => /1 equipamento\(s\) em manutenção/.test(a.texto)), 'deve detectar "Em manutenção"');
});

test('CODE-3: obterVencimentoAluno usa createdAt em camelCase quando planEndDate está vazio', () => {
  const src = lerFront('admin-alunos.js');
  const sandbox = {
    window: {},
    document: { getElementById: () => null, addEventListener() {} },
    statePlanos: [{ nome: 'Mensal', preco: 120, dias: 30 }],
    stateMembers: [],
    FGAcoes: { registrar() {} },
    FG: { session: { get: () => '1' } }
  };
  vm.createContext(sandbox);
  vm.runInContext(src + '\nwindow.__venc = obterVencimentoAluno;', sandbox);
  const venc = sandbox.window.__venc({ plan: 'Mensal', createdAt: '2025-01-10T12:00:00.000Z' });
  assert.equal(venc, '2025-02-09');
});

test('CODE-4 & PERF-1: superadmin aguarda PUT antes do resumo e renderEmpresasSa não chama resumo', () => {
  const src = lerFront('superadmin-page.js');
  assert.match(src, /async function salvarPlanosSaas[\s\S]*await persistirPlanos\(\)/);
  assert.match(src, /async function removerPlanoSaas[\s\S]*await persistirPlanos\(\)/);
  assert.match(src, /async function excluirDespesaSa[\s\S]*await persistirDespesas\(\)/);
  const fnMatch = src.match(/function renderEmpresasSa\(\)\s*\{[\s\S]*?\n\s{4}\}/);
  assert.ok(fnMatch, 'renderEmpresasSa encontrada');
  assert.doesNotMatch(fnMatch[0], /atualizarResumoFinanceiroSa\(/, 'renderEmpresasSa não pode disparar /api/superadmin/resumo');
});

test('CODE-5: login.css não referencia tokens removidos (--brand-teal-soft-rgb, --brand-sand-rgb)', () => {
  const css = lerFront('login.css');
  assert.doesNotMatch(css, /--brand-teal-soft-rgb|--brand-sand-rgb/);
});

test('CODE-6: PUT /api/leads/:id inexistente devolve 404 e UUID inválido em privacidade/leads não gera 500', async () => {
  const r = await call('PUT', '/api/leads/00000000-0000-0000-0000-000000000999', {
    token: superToken, body: { status: 'em_contato' }
  });
  assert.equal(r.status, 404);
  const del = await call('DELETE', '/api/leads/nao-uuid', { token: superToken });
  assert.equal(del.status, 404);
  const priv = await call('PUT', '/api/superadmin/privacidade/pedidos/nao-uuid', {
    token: superToken, body: { status: 'concluido' }
  });
  assert.equal(priv.status, 404);
  const dbSrc = lerBackendDb();
  for (const fn of ['updatePedidoPrivacidadeStatus', 'deleteLead', 'updateLeadStatus']) {
    const m = dbSrc.match(new RegExp(`async function ${fn}\\([\\s\\S]*?\\n\\}`));
    assert.ok(m, fn);
    assert.match(m[0], /isInvalidUuid/, `${fn} deve tratar isInvalidUuid`);
  }
});

test('CODE-7: tabelaAusente existe em backend/db.js e não dispara ReferenceError', () => {
  const dbSrc = lerBackendDb();
  assert.match(dbSrc, /function tabelaAusente\(/);
  assert.doesNotMatch(lerFront('admin-inicio.js'), /===\s*'Manutenção'/);
});

test('SECURITY-2: docs/DEPLOY-RENDER.md documenta RLS em todas as 17 tabelas do projeto', () => {
  const doc = fs.readFileSync(path.join(__dirname, '..', 'docs', 'DEPLOY-RENDER.md'), 'utf8');
  const tabelas = [
    'academies', 'acessos', 'announcements', 'biometrias', 'despesas', 'equipamentos',
    'fichas_treino', 'financeiro_config', 'leads_alunos', 'leads_demonstracao',
    'members', 'pedidos_privacidade', 'plataforma_config', 'reservas_equipamentos',
    'tasks', 'treinos', 'users'
  ];
  for (const t of tabelas) {
    assert.match(doc, new RegExp(`ALTER TABLE\\s+${t}\\s+ENABLE ROW LEVEL SECURITY`, 'i'), `falta RLS para ${t} em DEPLOY-RENDER.md`);
  }
});

test('SECURITY-3: criação de academia valida e-mail, recusa wildcards e retorna 409 sem apagar usuário existente', async () => {
  for (const bad of ['sem-arroba', '%@teste.com', 'a*b@teste.com', 'a_b@sub_dom.com', '_@teste.com']) {
    const r = await call('POST', '/api/superadmin/academies', {
      token: superToken,
      body: { academyName: 'Acad Bad', ownerName: 'Dono Bad', ownerEmail: bad, password: 'senha1234', plan: 'Pro' }
    });
    assert.equal(r.status, 400, `esperava 400 para ${bad}, veio ${r.status}`);
  }

  const dup = await call('POST', '/api/superadmin/academies', {
    token: superToken,
    body: { academyName: 'Duplicada', ownerName: 'Outro', ownerEmail: 'dono-o10@teste.com', password: 'senha9999', plan: 'Pro' }
  });
  assert.equal(dup.status, 409);

  const antigoAindaEntra = await call('POST', '/api/login', {
    body: { email: 'dono-o10@teste.com', password: 'senha123' }
  });
  assert.equal(antigoAindaEntra.status, 200, 'login antigo não pode ter sido apagado');
});

test('SECURITY-4: funcionário não edita members (403); admin só grava status válido; XP vem dos exercícios; getMembers limpa caracteres do PostgREST', async () => {
  assert.equal((await call('PUT', `/api/members/${alunoA.id}`, { token: tokenFunc, body: { status: 'Inativo' } })).status, 403);
  assert.equal((await call('PUT', `/api/members/${alunoA.id}`, { token: tokenFunc, body: { plan: 'VIP' } })).status, 403);

  assert.equal((await call('PUT', `/api/members/${alunoA.id}`, { token: tokenDono, body: { status: 'VipSecreto' } })).status, 400);

  const okAdmin = await call('PUT', `/api/members/${alunoA.id}`, {
    token: tokenDono,
    body: { status: 'Pendente', academyId: 'outra-acad', id: 'forjado', role: 'superadmin' }
  });
  assert.equal(okAdmin.status, 200);
  assert.equal(okAdmin.body.status, 'Pendente');
  assert.equal(okAdmin.body.academyId, academiaA.id);
  await call('PUT', `/api/members/${alunoA.id}`, { token: tokenDono, body: { status: 'Ativo' } });

  const tr = await call('POST', '/api/aluno/treinos', {
    token: tokenAluno,
    body: {
      tipo: 'Treino A',
      minutos: 40,
      xp: 999999,
      exercicios: [{ nome: 'Supino reto', series: '4x10' }, { nome: 'Crucifixo', series: '3x12' }],
      finalizarSaida: false
    }
  });
  assert.equal(tr.status, 201);
  assert.equal(tr.body.treino.xp, 200, 'XP deve ser 100 por exercício ignorando payload.xp');

  const muitos = Array.from({ length: 50 }, (_, i) => ({ nome: `Ex ${i + 1}`, series: '3x10' }));
  const trCap = await call('POST', '/api/aluno/treinos', {
    token: tokenAluno,
    body: { tipo: 'Treino Maratona', minutos: 60, exercicios: muitos, finalizarSaida: false }
  });
  assert.equal(trCap.status, 201);
  // Regra nova: sem ficha salva valem no máximo 12 exercícios (1200 XP); o teto diário é 1500 XP
  // (já houve 200 XP no dia, então sobram 1300 e o limite de 12 é o que vale).
  assert.equal(trCap.body.treino.xp, 1200, 'teto de 12 exercícios sem ficha (1200 XP), dentro do teto diário de 1500');

  const dbSrc = lerBackendDb();
  const getMembersBlock = dbSrc.match(/async function getMembers\([\s\S]*?\n\}/);
  assert.ok(getMembersBlock);
  assert.match(getMembersBlock[0], /replace\(/, 'getMembers deve sanitizar ,()* da busca PostgREST');
});

test('SECURITY-5: boot não imprime SUPER_ADMIN_EMAIL e 500 não loga objeto Error inteiro', async () => {
  const origLog = console.log;
  const origErr = console.error;
  const logs = [];
  const errs = [];
  console.log = (...a) => logs.push(a.join(' '));
  console.error = (...a) => errs.push(a);
  try {
    await localFetch('users', { method: 'DELETE', query: `email=eq.${encodeURIComponent(process.env.SUPER_ADMIN_EMAIL)}` });
    await db.initDb();
    assert.ok(!logs.join('\n').includes(process.env.SUPER_ADMIN_EMAIL), 'não vazar SUPER_ADMIN_EMAIL no log');
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
  const serverSrc = fs.readFileSync(path.join(__dirname, '..', 'backend', 'server.js'), 'utf8');
  assert.doesNotMatch(serverSrc, /console\.error\('\[erro interno\]', req\.method, url\.pathname, error\)/);
  assert.match(serverSrc, /error\??\.code|error\??\.message/);
});

test('LGPD-2: bots não enviam referrer/userAgent/durationSeconds e leads_alunos não grava rastreamento', async () => {
  for (const botFile of ['lead-bot.js', 'lead-bot-aluno.js']) {
    const js = lerFront(botFile);
    assert.doesNotMatch(js, /referrer\s*:/);
    assert.doesNotMatch(js, /durationSeconds\s*:/);
    assert.doesNotMatch(js, /userAgent\s*:/);
  }
  const envAluno = await call('POST', '/api/captacao/aluno', {
    body: {
      nome: 'Mariana LGPD', whatsapp: '(00) 90000-0199', email: 'm@teste.com',
      cidade_informada: 'Campo Grande', academia_id: academiaA.id,
      modalidades: ['Musculação'], periodo_contato: 'Manhã', consentimento_lgpd: true,
      metadata: { originUrl: 'https://fitgesty.com/?utm_source=ig&utm_campaign=x', device: 'mobile', utms: { source: 'ig', campaign: 'x' } }
    }
  });
  assert.equal(envAluno.status, 201);
  const lista = await call('GET', '/api/captacao/alunos', { token: tokenDono });
  const salvo = lista.body.leads.find(l => l.nome === 'Mariana LGPD');
  assert.ok(salvo);
  assert.equal(salvo.origem_url ?? null, null);
  assert.equal(salvo.dispositivo ?? null, null);
  assert.equal(salvo.utm_source ?? null, null);
  assert.equal(salvo.utm_campaign ?? null, null);
});

// Regra atualizada pela Onda 11 (ADR-015): a biometria não guarda mais nada no navegador,
// então aluno.js não pode mais gravar nem ler fit_biometric_cred_id (antes o teste exigia mantê-la).
test('LGPD-3: aluno.js não grava nem lê fichas/XP nem a credencial biométrica no localStorage', () => {
  const js = lerFront('aluno.js');
  assert.doesNotMatch(js, /localStorage\.(get|set)Item\(\s*chaveStorage(Fichas|XpLocal)/);
  assert.match(js, /\/api\/aluno\/fichas/);
  assert.doesNotMatch(js, /localStorage\.(get|set)Item\(\s*['"]fit_biometric_cred_id/);
  assert.match(js, /localStorage\.removeItem/);
});

test('PERF-2 & PERF-3: busca Pro usa limit=500 e admin faz uma única carga inicial de /api/captacao/alunos', () => {
  const dbSrc = lerBackendDb();
  const buscaPro = dbSrc.match(/async function searchActiveProAcademiesByCity\([\s\S]*?\n\}/);
  assert.ok(buscaPro);
  assert.match(buscaPro[0], /limit=500/);

  const leadsJs = lerFront('admin-leads.js');
  assert.doesNotMatch(leadsJs, /if \(typeof carregarTudo === 'function'\)[\s\S]*loadLeads\(\)/, 'admin-leads.js não deve duplicar loadLeads no boot');
});
