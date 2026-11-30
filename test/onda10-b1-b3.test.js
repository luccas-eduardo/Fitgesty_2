/*
  Onda 10 — Parte B (B1, B2, B3): Testes TDD (feliz, borda, erro).
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-onda10-b1-b3-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-b13@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-b13-12345';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-o10-b13-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

const PUB = path.join(__dirname, '..', 'frontend', 'public');
const lerFront = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

let ipSeq = 400;
const novoIp = () => `10.11.0.${++ipSeq}`;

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

let acad, tokenDono, tokenSuper, tokenAlunoAtivo, alunoAtivo, tokenAlunoPendente, tokenAlunoVencido;

before(async () => {
  await db.initDb();
  resetRateLimits();
  tokenSuper = (await call('POST', '/api/login', {
    body: { email: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD }
  })).body.token;
  acad = await db.createAcademyWithAdmin({
    academyName: 'Academia B13', ownerName: 'Dono B13', ownerEmail: 'dono-b13@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  tokenDono = (await call('POST', '/api/login', { body: { email: 'dono-b13@teste.com', password: 'senha123' } })).body.token;

  alunoAtivo = await db.insertMemberWithLogin(acad.id, {
    name: 'João Presença', email: 'ativo-b13@teste.com', plan: 'Mensal', planEndDate: '2099-12-31', status: 'Ativo', password: 'senha123'
  });
  await db.insertMemberWithLogin(acad.id, {
    name: 'Maria Pendente', email: 'pend-b13@teste.com', plan: 'Mensal', status: 'Pendente', password: 'senha123'
  });
  await db.insertMemberWithLogin(acad.id, {
    name: 'Pedro Vencido', email: 'venc-b13@teste.com', plan: 'Mensal', planEndDate: '2020-01-01', status: 'Ativo', password: 'senha123'
  });
  tokenAlunoAtivo = (await call('POST', '/api/login', { body: { email: 'ativo-b13@teste.com', password: 'senha123' } })).body.token;
  tokenAlunoPendente = (await call('POST', '/api/login', { body: { email: 'pend-b13@teste.com', password: 'senha123' } })).body.token;
  tokenAlunoVencido = (await call('POST', '/api/login', { body: { email: 'venc-b13@teste.com', password: 'senha123' } })).body.token;
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  resetRateLimits();
});

test('B1: theme-manager aplica large-font em html e body, atualiza botão/aria-pressed e regra fica em design-tokens.css', () => {
  const tokensCss = lerFront('design-tokens.css');
  const adminCss = lerFront('admin-estilos.css');
  const adminPainel = lerFront('admin-painel.js');
  assert.match(tokensCss, /html\.large-font/);
  assert.doesNotMatch(adminCss, /html\.large-font/);
  assert.doesNotMatch(adminPainel, /syncHtmlFont/);

  function classList() {
    const s = new Set();
    return {
      toggle(c, force) {
        if (force === true) s.add(c);
        else if (force === false) s.delete(c);
        else if (s.has(c)) s.delete(c); else s.add(c);
        return s.has(c);
      },
      contains: (c) => s.has(c)
    };
  }
  const htmlEl = { classList: classList(), setAttribute() {}, getAttribute() { return 'light'; } };
  const bodyEl = { classList: classList() };
  const listeners = {};
  const fontListeners = [];
  const fontBtn = {
    textContent: '', attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(ev, fn) { if (ev === 'click') fontListeners.push(fn); }
  };
  const store = new Map([['fitgesty_large_font', 'true']]);
  const sb = {
    window: {},
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    document: {
      documentElement: htmlEl,
      body: bodyEl,
      addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
      getElementById: (id) => (id === 'fontButton' ? fontBtn : null),
      querySelectorAll: () => []
    }
  };
  vm.createContext(sb);
  vm.runInContext(lerFront('theme-manager.js'), sb);
  listeners.DOMContentLoaded.forEach(fn => fn());

  assert.equal(htmlEl.classList.contains('large-font'), true, 'html recebe large-font ao carregar');
  assert.equal(bodyEl.classList.contains('large-font'), true);
  assert.equal(fontBtn.textContent, 'A- Fonte normal');
  assert.equal(fontBtn.attrs['aria-pressed'], 'true');

  fontListeners[0]();
  assert.equal(htmlEl.classList.contains('large-font'), false, 'html remove large-font ao clicar');
  assert.equal(bodyEl.classList.contains('large-font'), false);
  assert.equal(fontBtn.textContent, 'A+ Fonte maior');
  assert.equal(fontBtn.attrs['aria-pressed'], 'false');
});

test('B2: entrada/saída pelo app — feliz, idempotente, bloqueios (pendente/vencido/sem entrada), dono vê presente e treino não falha saída', async () => {
  const saidaSem = await call('POST', '/api/catraca/passagem', { token: tokenAlunoAtivo, body: { tipo: 'SAIDA' } });
  assert.equal(saidaSem.status, 409);
  assert.match(saidaSem.body.mensagem || saidaSem.body.error || '', /ainda não registrou entrada/i);

  const trSemEntrada = await call('POST', '/api/aluno/treinos', {
    token: tokenAlunoAtivo,
    body: { tipo: 'Treino A', minutos: 30, exercicios: [{ nome: 'Supino', series: '3x10' }], finalizarSaida: true }
  });
  assert.equal(trSemEntrada.status, 201);
  assert.equal(trSemEntrada.body.saida, null, 'não grava saída quando não havia entrada aberta');

  assert.equal((await call('POST', '/api/catraca/passagem', { token: tokenAlunoPendente, body: { tipo: 'ENTRADA' } })).status, 403);
  const venc = await call('POST', '/api/catraca/passagem', { token: tokenAlunoVencido, body: { tipo: 'ENTRADA' } });
  assert.equal(venc.status, 403);
  assert.match(venc.body.mensagem || venc.body.error || '', /plano está vencido/i);

  assert.equal((await call('POST', '/api/catraca/passagem', { token: tokenDono, body: { tipo: 'ENTRADA' } })).status, 403);
  assert.equal((await call('POST', '/api/catraca/passagem', { token: tokenSuper, body: { tipo: 'ENTRADA' } })).status, 403);

  const ent = await call('POST', '/api/catraca/passagem', { token: tokenAlunoAtivo, body: { tipo: 'ENTRADA' } });
  assert.equal(ent.status, 200);
  assert.equal(ent.body.jaPresente, false);

  const entDup = await call('POST', '/api/catraca/passagem', { token: tokenAlunoAtivo, body: { tipo: 'ENTRADA' } });
  assert.equal(entDup.status, 200);
  assert.equal(entDup.body.jaPresente, true);

  const dash = await call('GET', '/api/aluno/dashboard', { token: tokenAlunoAtivo });
  assert.equal(dash.status, 200);
  assert.equal(dash.body.presenca.presente, true);
  assert.ok(dash.body.presenca.desde);

  const st1 = await call('GET', '/api/catraca/status', { token: tokenDono });
  assert.equal(st1.status, 200);
  assert.ok(st1.body.presentesAgora.some(p => String(p.aluno_id) === String(alunoAtivo.id)));

  const saidaOk = await call('POST', '/api/catraca/passagem', { token: tokenAlunoAtivo, body: { tipo: 'SAIDA' } });
  assert.equal(saidaOk.status, 200);

  const st2 = await call('GET', '/api/catraca/status', { token: tokenDono });
  assert.equal(st2.body.presentesAgora.some(p => String(p.aluno_id) === String(alunoAtivo.id)), false);

  const dashFora = await call('GET', '/api/aluno/dashboard', { token: tokenAlunoAtivo });
  assert.equal(dashFora.body.presenca.presente, false);
});

test('B3: rotas de reservas respondem 404 e telas não exibem Reservas no menu ou formulários', async () => {
  for (const m of ['GET', 'POST']) {
    assert.equal((await call(m, '/api/reservas', { token: tokenDono, body: {} })).status, 404);
    assert.equal((await call(m, '/api/reservas', { token: tokenAlunoAtivo, body: {} })).status, 404);
  }
  assert.equal((await call('DELETE', '/api/reservas/1', { token: tokenDono })).status, 404);

  for (const html of ['aluno.html', 'admin.html', 'funcionario.html']) {
    const src = lerFront(html);
    assert.doesNotMatch(src, /data-view="[^"]*reservas/i, `${html} ainda tem vista de reservas no menu`);
    assert.doesNotMatch(src, />Reservas</i, `${html} ainda exibe item Reservas`);
  }
  const adminHtml = lerFront('admin.html');
  assert.doesNotMatch(adminHtml, /Quantidade \/ limite de reservas/);
  assert.match(adminHtml, /<label for="eqQuantidade">Quantidade<\/label>/);
  for (const jsFile of fs.readdirSync(PUB).filter(f => f.endsWith('.js'))) {
    assert.doesNotMatch(lerFront(jsFile), /\/api\/reservas/, `${jsFile} ainda chama /api/reservas`);
  }
});
