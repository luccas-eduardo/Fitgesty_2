/*
  Pedidos de privacidade (LGPD): envio público com validação e limite de tentativas;
  leitura e atualização só pelo superadmin; LP com o link e o formulário.
  Executa in-process com banco local temporário.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-privacidade-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-priv@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-priv-12345';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-priv-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

let ipSeq = 300;
const novoIp = () => `10.7.0.${++ipSeq}`;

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

let superToken, tokenDono;

before(async () => {
  await db.initDb();
  resetRateLimits();
  superToken = (await call('POST', '/api/login', {
    body: { email: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD }
  })).body.token;
  await db.createAcademyWithAdmin({
    academyName: 'Academia Privacidade', ownerName: 'Dono Priv', ownerEmail: 'dono-priv@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  tokenDono = (await call('POST', '/api/login', { body: { email: 'dono-priv@teste.com', password: 'senha123' } })).body.token;
});

const pedidoValido = (extra = {}) => ({
  nome: 'Maria Titular', contato: 'maria@exemplo.com', tipo: 'exclusao', observacao: 'Quero apagar meus dados.', ...extra
});

test('público: envia pedido válido (e-mail ou WhatsApp) e recebe 201 sem expor dados', async () => {
  const email = await call('POST', '/api/privacidade/pedidos', { body: pedidoValido() });
  assert.equal(email.status, 201);
  assert.equal(email.body.ok, true);
  assert.ok(!('contato' in email.body), 'a resposta não devolve o contato');

  const tel = await call('POST', '/api/privacidade/pedidos', { body: pedidoValido({ contato: '(67) 90000-1234', tipo: 'acesso' }) });
  assert.equal(tel.status, 201);
});

test('erro: rejeita nome curto, contato inválido, tipo desconhecido e observação longa', async () => {
  assert.equal((await call('POST', '/api/privacidade/pedidos', { body: pedidoValido({ nome: 'A' }) })).status, 400);
  assert.equal((await call('POST', '/api/privacidade/pedidos', { body: pedidoValido({ contato: 'não é contato' }) })).status, 400);
  assert.equal((await call('POST', '/api/privacidade/pedidos', { body: pedidoValido({ tipo: 'apagar tudo' }) })).status, 400);
  assert.equal((await call('POST', '/api/privacidade/pedidos', { body: pedidoValido({ observacao: 'x'.repeat(501) }) })).status, 400);
});

test('limite: a sexta tentativa do mesmo IP recebe 429', async () => {
  const ip = novoIp();
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await call('POST', '/api/privacidade/pedidos', { body: pedidoValido(), ip })).status, 201);
  }
  assert.equal((await call('POST', '/api/privacidade/pedidos', { body: pedidoValido(), ip })).status, 429);
});

test('leitura e atualização: só o superadmin; dono recebe 403', async () => {
  const lista = await call('GET', '/api/superadmin/privacidade/pedidos', { token: superToken });
  assert.equal(lista.status, 200);
  assert.ok(lista.body.length >= 1);
  const id = lista.body[0].id;

  assert.equal((await call('GET', '/api/superadmin/privacidade/pedidos', { token: tokenDono })).status, 403);
  assert.equal((await call('GET', '/api/superadmin/privacidade/pedidos')).status, 401);

  const atualiza = await call('PUT', `/api/superadmin/privacidade/pedidos/${id}`, { token: superToken, body: { status: 'em_analise' } });
  assert.equal(atualiza.status, 200);
  assert.equal((await call('PUT', `/api/superadmin/privacidade/pedidos/${id}`, { token: superToken, body: { status: 'apagado' } })).status, 400);
  assert.equal((await call('PUT', `/api/superadmin/privacidade/pedidos/${id}`, { token: tokenDono, body: { status: 'concluido' } })).status, 403);

  assert.equal((await call('DELETE', `/api/superadmin/privacidade/pedidos/${id}`)).status, 401);
  assert.equal((await call('DELETE', `/api/superadmin/privacidade/pedidos/${id}`, { token: tokenDono })).status, 403);
  const exc = await call('DELETE', `/api/superadmin/privacidade/pedidos/${id}`, { token: superToken });
  assert.equal(exc.status, 200);
  assert.equal(exc.body.ok, true);
  assert.equal((await call('DELETE', `/api/superadmin/privacidade/pedidos/${id}`, { token: superToken })).status, 404);
});

test('LP: link no rodapé leva à página de privacidade, que tem o formulário e o script que envia o pedido', () => {
  const pub = path.join(__dirname, '..', 'frontend', 'public');
  const idx = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
  assert.match(idx, /href="\/privacidade\.html"/, 'link do rodapé');
  const pagina = fs.readFileSync(path.join(pub, 'privacidade.html'), 'utf8');
  assert.match(pagina, /id="formPrivacidade"/, 'formulário');
  const js = fs.readFileSync(path.join(pub, 'privacidade.js'), 'utf8');
  assert.match(js, /\/api\/privacidade\/pedidos/, 'o formulário envia o pedido ao servidor');
});
