/*
  Cache de imagens estáticas, ícone leve nos usos pequenos e copy de LGPD do lead de aluno.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-cache-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-cache@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-cache-12345';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

process.env.FITGESTY_LOCAL_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-cache-')), 'db.json');
const { server } = require('../backend/server');

const PUB = path.join(__dirname, '..', 'frontend', 'public');
const ler = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

function get(url) {
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    req.method = 'GET'; req.url = url;
    req.socket = { remoteAddress: '10.9.0.1' };
    req.headers = { host: 'localhost:3000' };
    const res = {
      _headers: {},
      setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
      getHeader(k) { return this._headers[k.toLowerCase()]; },
      removeHeader(k) { delete this._headers[k.toLowerCase()]; },
      writeHead(s, h = {}) { this.status = s; for (const [k, v] of Object.entries(h)) this._headers[k.toLowerCase()] = v; },
      end() { resolve({ status: this.status, headers: this._headers }); }
    };
    server.emit('request', req, res);
    setTimeout(() => reject(new Error('timeout ' + url)), 5000).unref();
  });
}

test('imagem da landing recebe max-age de 1 dia', async () => {
  const r = await get('/assets/lp/hero-academia.jpg');
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'public, max-age=86400');
});

test('png também é cacheado; HTML da raiz segue no-store', async () => {
  assert.match((await get('/assets/icon-128.png')).headers['cache-control'], /max-age=86400/);
  const raiz = await get('/');
  assert.match(raiz.headers['cache-control'], /no-store/);
});

test('arquivo inexistente devolve 404 sem cabeçalho de cache público', async () => {
  const r = await get('/assets/lp/nao-existe.jpg');
  assert.equal(r.status, 404);
  assert.ok(!/max-age/.test(r.headers['cache-control'] || ''));
});

test('ícones de 24-28 px usam icon-128.png e o arquivo existe', () => {
  assert.ok(fs.existsSync(path.join(PUB, 'assets/icon-128.png')));
  const usos = [...ler('index.html').matchAll(/<img[^>]*assets\/icon[^>]*>/g), ...ler('login.html').matchAll(/<img[^>]*assets\/icon[^>]*>/g)];
  assert.ok(usos.length >= 3);
  for (const m of usos) {
    if (/width="(24|28)"/.test(m[0])) assert.ok(m[0].includes('icon-128.png'), m[0]);
  }
  assert.match(ler('lead-bot.js'), /avatarImg\.src = 'assets\/icon-128\.png'/);
  assert.ok(!/avatarImg\.src = 'assets\/icon\.png'/.test(ler('lead-bot.js')));
});

test('copy do lead de aluno: sem "somente no funil" e cita a plataforma', () => {
  for (const f of ['index.html', 'lead-bot-aluno.js']) {
    const t = ler(f);
    assert.ok(!t.includes('somente no funil'), f);
    assert.match(t, /equipe da plataforma FitGesty/, f);
  }
});

test('copy mantém retenção de 12 meses e direito de exclusão', () => {
  assert.match(ler('lead-bot-aluno.js'), /exclusão/);
  assert.match(ler('lead-bot-aluno.js'), /12 meses/);
});
