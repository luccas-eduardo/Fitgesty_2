/*
  Onda 10 — Parte B (B8, B9, B10): Testes TDD (feliz, borda, erro).
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-onda10-b8-b10-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-b810@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-b810-12345';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-o10-b810-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

const PUB = path.join(__dirname, '..', 'frontend', 'public');
const lerFront = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

let ipSeq = 100;
const novoIp = () => `10.14.0.${++ipSeq}`;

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

let tokenSuper, tokenDono, acad;

before(async () => {
  await db.initDb();
  resetRateLimits();
  tokenSuper = (await call('POST', '/api/login', {
    body: { email: 'mestre-b810@teste.com', password: 'mestre-b810-12345' }
  })).body.token;
  acad = await db.createAcademyWithAdmin({
    academyName: 'Academia Base B810',
    ownerName: 'Gestor Base',
    ownerEmail: 'dono-b810@teste.com',
    password: 'senha123',
    plan: 'Pro',
    cidade: 'Campo Grande',
    uf: 'MS'
  });
  tokenDono = (await call('POST', '/api/login', {
    body: { email: 'dono-b810@teste.com', password: 'senha123' }
  })).body.token;
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('B8: superadmin cria/edita telefone do responsável, tabela sem ID: e painel Dados', async () => {
  // Feliz: cria empresa com telefone DDD 00 formatado e normaliza
  const criada = await call('POST', '/api/superadmin/academies', {
    token: tokenSuper,
    body: {
      academyName: 'Academia Telefone',
      ownerName: 'Paula Gestora',
      ownerEmail: 'paula-b8@teste.com',
      password: 'senha123',
      plan: 'Pro',
      cidade: 'Dourados',
      uf: 'MS',
      ownerPhone: '(00) 99999-0001'
    }
  });
  assert.equal(criada.status, 201);
  assert.equal(criada.body.owner_phone, '00999990001');

  // Feliz: edita telefone via PUT
  const editada = await call('PUT', `/api/superadmin/academies/${criada.body.id}`, {
    token: tokenSuper,
    body: { ownerPhone: '(00) 98888-1234' }
  });
  assert.equal(editada.status, 200);
  assert.equal(editada.body.owner_phone, '00988881234');

  // Borda: criar sem telefone e limpar telefone via PUT -> null
  const semTel = await call('POST', '/api/superadmin/academies', {
    token: tokenSuper,
    body: {
      academyName: 'Academia Sem Tel',
      ownerName: 'Rafael Gestor',
      ownerEmail: 'rafael-b8@teste.com',
      password: 'senha123',
      plan: 'Starter'
    }
  });
  assert.equal(semTel.status, 201);
  assert.equal(semTel.body.owner_phone ?? null, null);

  const limpaTel = await call('PUT', `/api/superadmin/academies/${criada.body.id}`, {
    token: tokenSuper,
    body: { ownerPhone: '' }
  });
  assert.equal(limpaTel.status, 200);
  assert.equal(limpaTel.body.owner_phone, null);

  // Erro: telefone inválido -> 400; sem superadmin -> 403
  assert.equal((await call('POST', '/api/superadmin/academies', {
    token: tokenSuper,
    body: {
      academyName: 'Acad Invalida', ownerName: 'Teste', ownerEmail: 'inv-b8@teste.com',
      password: 'senha123', ownerPhone: '123'
    }
  })).status, 400);

  assert.equal((await call('PUT', `/api/superadmin/academies/${criada.body.id}`, {
    token: tokenSuper,
    body: { ownerPhone: 'abc1234567' }
  })).status, 400);

  assert.equal((await call('PUT', `/api/superadmin/academies/${criada.body.id}`, {
    token: tokenDono,
    body: { ownerPhone: '00999990002' }
  })).status, 403);

  // Estático e SQL
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'docs', 'sql', '2026-11-30-academia-telefone.sql')));
  const empresasJs = lerFront('superadmin-empresas.js');
  const pageJs = lerFront('superadmin-page.js');
  const saHtml = lerFront('superadmin.html');
  assert.doesNotMatch(empresasJs + pageJs, /ID:\s*\$\{escapeHtml\(a\.id\)\}/, 'célula da empresa não deve mais exibir ID:');
  assert.match(empresasJs, /Dados/);
  assert.match(empresasJs, /Não informado/);
  assert.match(saHtml, /id="ownerPhone"/);
  assert.match(saHtml, /id="drawerDadosEmpresa"/);
});

test('B9: .fg-btn-danger único em fitgesty-ui.css, .fg-acoes em múltiplos botões, sem window.confirm e sem classes mortas', async () => {
  const uiCss = lerFront('fitgesty-ui.css');
  const utilCss = lerFront('fg-utilitarios.css');
  const leadsCss = lerFront('superadmin-leads.css');
  const contrastSrc = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'contrast-check.js'), 'utf8');

  assert.match(uiCss, /\.fg-btn-danger\s*\{/);
  assert.match(uiCss, /\.fg-acoes\s*\{/);
  assert.doesNotMatch(utilCss, /\.fg-btn-danger\s*\{/, 'fg-btn-danger deve ficar só em fitgesty-ui.css');
  assert.ok(uiCss.split('\n').length <= 700, `fitgesty-ui.css com ${uiCss.split('\n').length} linhas (> 700)`);
  assert.match(contrastSrc, /danger/, 'contrast-check.js deve validar par do fg-btn-danger');

  for (const morta of ['fg-u-04', 'fg-u-10', 'fg-u-38', 'fg-u-35']) {
    assert.doesNotMatch(utilCss, new RegExp(`\\.${morta}\\b`), `${morta} sem uso deve sair de fg-utilitarios.css`);
  }

  const arquivos = fs.readdirSync(PUB).filter(f => /\.(js|html)$/.test(f));
  for (const f of arquivos) {
    const src = lerFront(f);
    assert.doesNotMatch(src, /\bwindow\.confirm\s*\(|\bconfirm\s*\(/, `${f} ainda usa window.confirm/confirm`);
    for (const morta of ['fg-u-04', 'fg-u-10', 'fg-u-38', 'fg-u-35']) {
      assert.doesNotMatch(src, new RegExp(morta), `${f} ainda referencia ${morta}`);
    }
    // Botões com texto "Excluir" via HTML template precisam de fg-btn-danger (exceto modal confirmar que usa textContent dinamico ou fg-btn-danger direto)
    const btnsTemplate = src.match(/<button\b[^>]*>Excluir<\/button>/g) || [];
    for (const b of btnsTemplate) {
      assert.match(b, /fg-btn-danger/, `${f}: botão Excluir sem fg-btn-danger: ${b}`);
    }
  }

  // Botões montados via DOM (superadmin-leads, admin-leads, superadmin-page)
  assert.match(lerFront('superadmin-leads.js'), /fg-acoes/);
  assert.match(lerFront('superadmin-leads.js'), /fg-btn fg-btn-danger fg-lead-delete-btn/);
  assert.doesNotMatch(leadsCss, /\.fg-lead-toggle-btn\s*\{[^}]*padding:/, 'Detalhes e Excluir devem manter o mesmo tamanho do .fg-btn');
  assert.match(lerFront('admin-leads.js'), /fg-btn fg-btn-danger fg-captacao-delete-btn/);
  assert.match(lerFront('superadmin-page.js'), /bt\.className\s*=\s*'fg-btn fg-btn-danger'/);
});

test('B10: getStatusPresenca conta entradasHoje/saidasHoje (TZ_APP), auto-refresh 30s com visibilityState e 3 tooltips', async () => {
  const al = await db.insertMemberWithLogin(acad.id, {
    name: 'Aluno B10', email: 'aluno-b10@teste.com', password: 'senha123',
    phone: '00999990010', plan: 'Pro', status: 'Ativo'
  });
  const tokAl = (await call('POST', '/api/login', { body: { email: 'aluno-b10@teste.com', password: 'senha123' } })).body.token;

  // 2 entradas ontem (mais outra academia isolada não deve vazar)
  const ontem = new Date(Date.now() - 26 * 3600000).toISOString();
  await db.registrarEntradaApp({ academyId: acad.id, alunoId: al.id, alunoNome: al.name, dataHora: ontem });
  await db.registrarEntradaApp({ academyId: acad.id, alunoId: al.id, alunoNome: al.name, dataHora: ontem });

  // 1 entrada hoje pelo app
  const entHoje = await call('POST', '/api/catraca/passagem', { token: tokAl, body: { tipo: 'ENTRADA' } });
  assert.equal(entHoje.status, 200);

  const st1 = await call('GET', '/api/catraca/status', { token: tokenDono });
  assert.equal(st1.status, 200);
  assert.equal(st1.body.entradasHoje, 1, 'deve contar apenas entradas de hoje');
  assert.equal(st1.body.saidasHoje, 0);
  assert.equal(st1.body.totalPresentes, 1);

  // Aluno sai -> totalPresentes cai e saidasHoje sobe
  const saiHoje = await call('POST', '/api/catraca/passagem', { token: tokAl, body: { tipo: 'SAIDA' } });
  assert.equal(saiHoje.status, 200);

  const st2 = await call('GET', '/api/catraca/status', { token: tokenDono });
  assert.equal(st2.status, 200);
  assert.equal(st2.body.entradasHoje, 1);
  assert.equal(st2.body.saidasHoje, 1);
  assert.equal(st2.body.totalPresentes, 0);

  // Erro: aluno não lê status da catraca da academia
  assert.equal((await call('GET', '/api/catraca/status', { token: tokAl })).status, 403);

  // Estático: tooltips + auto-refresh + fitgesty-ui.css <= 700
  const adminHtml = lerFront('admin.html');
  const painelJs = lerFront('admin-painel.js');
  const uiCss = lerFront('fitgesty-ui.css');
  const catracaSec = /id="view-catraca"[\s\S]*?<\/section>/.exec(adminHtml)?.[0] || '';
  const infoBtns = catracaSec.match(/class="fg-info"[^>]*aria-describedby="([^"]+)"/g) || [];
  assert.equal(infoBtns.length, 3, 'os 3 KPIs do controle de acesso devem ter .fg-info');
  for (const tipId of ['tipCatracaPresentes', 'tipCatracaEntradas', 'tipCatracaSaidas']) {
    assert.match(catracaSec, new RegExp(`aria-describedby="${tipId}"`));
    assert.match(catracaSec, new RegExp(`id="${tipId}"[^>]*role="tooltip"`));
  }
  assert.match(painelJs, /entradasHoje/);
  assert.match(painelJs, /saidasHoje/);
  assert.match(painelJs, /visibilityState/);
  assert.match(painelJs, /30000/);
  assert.match(painelJs, /clearInterval/);
  assert.match(uiCss, /\.fg-info\s*\{/);
  assert.match(uiCss, /\.fg-tooltip\s*\{/);
  assert.ok(uiCss.split('\n').length <= 700, `fitgesty-ui.css com ${uiCss.split('\n').length} linhas (> 700)`);
});
