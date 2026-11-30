/*
  Onda 12 — Parte A (Dono edita aluno) e Parte B (Demonstração Starter x Pro):
  Testes TDD cobrindo feliz, borda e erro.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-onda12-testes-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-o12@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-o12-12345';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-o12-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

const PUB = path.join(__dirname, '..', 'frontend', 'public');
const lerFront = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

let ipSeq = 100;
const novoIp = () => `10.16.0.${++ipSeq}`;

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

let acadA, acadB, tokenDonoA, tokenDonoB, tokenFuncA, tokenAluno1, aluno1, aluno2;

before(async () => {
  await db.initDb();
  resetRateLimits();

  acadA = await db.createAcademyWithAdmin({
    academyName: 'Academia Pro O12', ownerName: 'Dono A', ownerEmail: 'dono-a-o12@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  acadB = await db.createAcademyWithAdmin({
    academyName: 'Academia B O12', ownerName: 'Dono B', ownerEmail: 'dono-b-o12@teste.com',
    password: 'senha123', plan: 'Starter', cidade: 'Dourados', uf: 'MS'
  });

  await db.salvarFinanceiroConfig(acadA.id, {
    planos: [
      { id: 'mensal', nome: 'Mensal', preco: 120, dias: 30 },
      { id: 'premium', nome: 'Premium Inclusivo', preco: 180, dias: 30 }
    ]
  });

  const { localFetch } = require('../backend/local-db');
  await localFetch('users', {
    method: 'POST',
    body: {
      id: 'func-o12-1',
      name: 'Func O12',
      email: 'func-o12@teste.com',
      password_hash: db.hashPassword('senha123'),
      role: 'funcionario',
      academy_id: acadA.id,
      created_at: new Date().toISOString()
    }
  });

  tokenDonoA = (await call('POST', '/api/login', { body: { email: 'dono-a-o12@teste.com', password: 'senha123' } })).body.token;
  tokenDonoB = (await call('POST', '/api/login', { body: { email: 'dono-b-o12@teste.com', password: 'senha123' } })).body.token;
  tokenFuncA = (await call('POST', '/api/login', { body: { email: 'func-o12@teste.com', password: 'senha123' } })).body.token;

  aluno1 = await db.insertMemberWithLogin(acadA.id, {
    name: 'Aluno Um O12', email: 'aluno1-o12@teste.com', password: 'senha123',
    phone: '00999990001', plan: 'Mensal', status: 'Ativo'
  });
  aluno2 = await db.insertMemberWithLogin(acadA.id, {
    name: 'Aluno Dois O12', email: 'aluno2-o12@teste.com', password: 'senha123',
    phone: '00999990002', plan: 'Mensal', status: 'Ativo'
  });
  tokenAluno1 = (await call('POST', '/api/login', { body: { email: 'aluno1-o12@teste.com', password: 'senha123' } })).body.token;
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Parte A (feliz): dono edita dados completos, troca e-mail e redefine senha do aluno', async () => {
  const res = await call('PUT', `/api/members/${aluno1.id}`, {
    token: tokenDonoA,
    body: {
      name: 'Aluno Um Editado',
      email: 'ALUNO1.NOVO@TESTE.COM',
      phone: '(00) 98888-7766',
      plan: 'Premium Inclusivo',
      planEndDate: '2027-01-15',
      status: 'Pendente',
      accessibilityNeeds: 'Fonte ampliada',
      accessibilityConsent: true,
      password: 'novaSenha123'
    }
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.name, 'Aluno Um Editado');
  assert.equal(res.body.email, 'aluno1.novo@teste.com');
  assert.equal(res.body.phone, '00988887766');
  assert.equal(res.body.plan, 'Premium Inclusivo');
  assert.equal(res.body.planEndDate, '2027-01-15');
  assert.equal(res.body.status, 'Pendente');
  assert.equal(res.body.accessibilityNeeds, 'Fonte ampliada');
  assert.equal(res.body.password, undefined);
  assert.equal(res.body.passwordHash, undefined);

  // Aluno entra com e-mail novo e senha nova (e não com os antigos)
  assert.equal((await call('POST', '/api/login', { body: { email: 'aluno1-o12@teste.com', password: 'novaSenha123' } })).status, 401);
  assert.equal((await call('POST', '/api/login', { body: { email: 'aluno1.novo@teste.com', password: 'senha123' } })).status, 401);
  const loginNovo = await call('POST', '/api/login', { body: { email: 'aluno1.novo@teste.com', password: 'novaSenha123' } });
  assert.equal(loginNovo.status, 200);

  const perfil = await call('GET', '/api/aluno/perfil', { token: loginNovo.body.token });
  assert.equal(perfil.status, 200);
  assert.equal(perfil.body.name, 'Aluno Um Editado');
});

test('Parte A (borda): vencimento vazio aceito, campos extras ignorados, senha em branco mantém atual', async () => {
  const res = await call('PUT', `/api/members/${aluno2.id}`, {
    token: tokenDonoA,
    body: {
      name: '  Aluno Dois Borda  ',
      phone: '(00) 97777-6655',
      planEndDate: '',
      password: '',
      academyId: acadB.id,
      role: 'superadmin',
      id: 'outro-id'
    }
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.name, 'Aluno Dois Borda');
  assert.equal(res.body.academyId, acadA.id);
  assert.equal(res.body.planEndDate, null);

  // Senha antiga preservada
  assert.equal((await call('POST', '/api/login', { body: { email: 'aluno2-o12@teste.com', password: 'senha123' } })).status, 200);
});

test('Parte A (erro): e-mail duplicado 409, plano inexistente 400, status inválido 400, senha curta 400, IDOR/RBAC 403', async () => {
  // E-mail duplicado de outro aluno -> 409 e não altera nome
  const dup = await call('PUT', `/api/members/${aluno2.id}`, {
    token: tokenDonoA,
    body: { name: 'Nao Deve Salvar', email: 'aluno1.novo@teste.com' }
  });
  assert.equal(dup.status, 409);
  const lista = await call('GET', '/api/members', { token: tokenDonoA });
  const a2 = lista.body.find(m => m.id === aluno2.id);
  assert.equal(a2.name, 'Aluno Dois Borda');

  // E-mail de usuário dono -> 409
  assert.equal((await call('PUT', `/api/members/${aluno2.id}`, {
    token: tokenDonoA, body: { email: 'dono-b-o12@teste.com' }
  })).status, 409);

  // Plano inexistente -> 400
  assert.equal((await call('PUT', `/api/members/${aluno2.id}`, {
    token: tokenDonoA, body: { plan: 'Plano Fantasma' }
  })).status, 400);

  // Situação fora da allowlist -> 400
  assert.equal((await call('PUT', `/api/members/${aluno2.id}`, {
    token: tokenDonoA, body: { status: 'VIP' }
  })).status, 400);

  // Nome curto -> 400
  assert.equal((await call('PUT', `/api/members/${aluno2.id}`, {
    token: tokenDonoA, body: { name: 'A' }
  })).status, 400);

  // Senha < 6 -> 400
  assert.equal((await call('PUT', `/api/members/${aluno2.id}`, {
    token: tokenDonoA, body: { password: '12345' }
  })).status, 400);

  // IDOR e RBAC -> 403
  assert.equal((await call('PUT', `/api/members/${aluno2.id}`, {
    token: tokenDonoB, body: { name: 'Invasor' }
  })).status, 403);
  assert.equal((await call('PUT', `/api/members/${aluno2.id}`, {
    token: tokenFuncA, body: { plan: 'Premium Inclusivo' }
  })).status, 403);
  assert.equal((await call('PUT', `/api/members/${aluno2.id}`, {
    token: tokenAluno1, body: { name: 'Auto Edit' }
  })).status, 403);
});

test('Parte A (front estático): botão Editar em .fg-acoes e painel acessível com labels em admin-aluno-editar.js', () => {
  const alunosJs = lerFront('admin-alunos.js');
  const editarJs = lerFront('admin-aluno-editar.js');
  const adminJs = lerFront('admin.js');

  assert.match(alunosJs, /fg-acoes/);
  assert.match(alunosJs, /abrirEditarAluno/);
  assert.match(alunosJs, />Editar<\/button>/);
  assert.match(adminJs, /admin-aluno-editar\.js/);
  assert.match(editarJs, /Alterar o e-mail muda o login do aluno/);
  assert.match(editarJs, /aria-describedby/);
  assert.match(editarJs, /Escape/);
  assert.ok(editarJs.split('\n').length <= 700);
});

test('Parte B (front): Starter mostra selo Pro e aviso explicativo; topo mostra plano atual', () => {
  const leadsJs = lerFront('admin-leads.js');
  const painelJs = lerFront('admin-painel.js');
  const html = lerFront('admin.html');

  assert.match(html, /id="sidebarAcademyPlan"/);
  assert.match(leadsJs, /textContent\s*=\s*'Pro'/);
  assert.match(leadsJs, /Com ele, sua academia aparece para quem procura academia na sua cidade/);
  assert.match(painelJs, /sidebarAcademyPlan/);
  assert.doesNotMatch(lerFront('admin-recursos.js'), /^\s*statePlanos\[2\]\.preco\s*=/m, 'academias com < 3 planos não podem quebrar em renderFinanceiro');
});
