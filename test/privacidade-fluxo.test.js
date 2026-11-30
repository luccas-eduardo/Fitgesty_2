/*
  Fluxo de privacidade (LGPD): rodapé da LP -> página própria -> confirmação com o contato.
  O endereço vem de PRIVACY_CONTACT_EMAIL (nunca escrito no código). Executa in-process.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-fluxo-priv-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-fluxo@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-fluxo-12345';

const { test, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-priv-fluxo-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

const PUBLIC = path.join(__dirname, '..', 'frontend', 'public');
const ler = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const CONTATO = 'mestre@fitgesty.com';

let ipSeq = 10;
const novoIp = () => `10.9.0.${++ipSeq}`;

function call(method, url, { body, ip = novoIp() } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = Readable.from(payload ? [Buffer.from(payload)] : []);
    req.method = method;
    req.url = url;
    req.socket = { remoteAddress: ip };
    req.headers = { host: 'localhost:3000', 'content-type': 'application/json' };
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

const pedido = (extra = {}) => ({
  nome: 'Maria Titular', contato: 'maria@exemplo.com', tipo: 'acesso', observacao: '', ...extra
});

before(async () => {
  await db.initDb();
  resetRateLimits();
});

beforeEach(() => { delete process.env.PRIVACY_CONTACT_EMAIL; });

// ── Landing ────────────────────────────────────────────────────────────────
test('feliz: rodapé da LP aponta para /privacidade.html e a LP não tem e-mail pessoal nem o formulário', () => {
  const html = ler('index.html');
  const rodape = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
  assert.match(rodape, /<a href="\/privacidade\.html"[^>]*>Privacidade e seus dados \(LGPD\)<\/a>/);
  assert.ok(!/kazuhirokamim/i.test(html), 'e-mail pessoal ainda na LP');
  assert.ok(!html.includes('id="formPrivacidade"'), 'o formulário deve morar só na página nova');
  assert.match(rodape, /equipe da plataforma/, 'texto de transparência dos leads preservado');
  assert.match(rodape, /12 meses/, 'prazo de retenção preservado no rodapé');
});

test('borda: nenhum arquivo de frontend/ ou backend/ contém e-mail pessoal do fundador', () => {
  const achados = [];
  const varrer = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { varrer(p); continue; }
      if (!/\.(html|js|css|json|md|sql|svg|txt)$/i.test(e.name)) continue;
      if (/kazuhirokamim/i.test(fs.readFileSync(p, 'utf8'))) achados.push(p);
    }
  };
  varrer(path.join(__dirname, '..', 'frontend'));
  varrer(path.join(__dirname, '..', 'backend'));
  assert.deepEqual(achados, []);
});

// ── Página pública ─────────────────────────────────────────────────────────
test('feliz: /privacidade.html responde 200 sem sessão, com formulário, aria-live e sem mailto', async () => {
  const r = await call('GET', '/privacidade.html');
  assert.equal(r.status, 200);
  const html = String(r.raw);
  assert.match(html, /<title>Privacidade e seus dados/);
  assert.match(html, /id="formPrivacidade"/);
  assert.match(html, /name="nome"/);
  assert.match(html, /name="contato"/);
  assert.match(html, /name="tipo"/);
  assert.match(html, /name="observacao"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /src="privacidade\.js"/);
  assert.ok(!/mailto:|wa\.me|tel:/i.test(html), 'a página não pode iniciar contato');
  assert.ok(!/kazuhirokamim|mestre@fitgesty/i.test(html), 'endereço não pode estar escrito na página');
});

test('borda: script da página envia ao endpoint existente, mostra o contato só como texto e trata erro', () => {
  const js = ler('privacidade.js');
  assert.match(js, /\/api\/privacidade\/pedidos/);
  assert.match(js, /Solicitação enviada para:/);
  assert.match(js, /será respondida pela equipe de privacidade da plataforma/);
  assert.match(js, /textContent/);
  assert.ok(!/innerHTML|mailto:|href\s*=/.test(js), 'contato nunca vira HTML nem link');
  assert.match(js, /\.focus\(\)/, 'foco no resultado');
  assert.ok(!/kazuhirokamim|mestre@fitgesty/i.test(js));
});

test('erro: caminhos inexistentes continuam 404 (a página nova não abre portão nenhum)', async () => {
  assert.equal((await call('GET', '/privacidade2.html')).status, 404);
});

// ── Backend: contato vindo do ambiente ─────────────────────────────────────
test('feliz: envio válido devolve o contato quando PRIVACY_CONTACT_EMAIL está definida', async () => {
  process.env.PRIVACY_CONTACT_EMAIL = CONTATO;
  const r = await call('POST', '/api/privacidade/pedidos', { body: pedido() });
  assert.equal(r.status, 201);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.contato, CONTATO);
});

test('borda: sem a variável, ou com valor inválido, a resposta não traz e-mail', async () => {
  const semVar = await call('POST', '/api/privacidade/pedidos', { body: pedido() });
  assert.equal(semVar.status, 201);
  assert.ok(!('contato' in semVar.body), 'sem variável não há campo contato');
  for (const ruim of ['', 'sem-arroba', 'a@b', 'dois@@x.com', 'espaco @x.com', 'x@y.com\r\nBcc: z@w.com', '<b>x@y.com</b>']) {
    process.env.PRIVACY_CONTACT_EMAIL = ruim;
    const r = await call('POST', '/api/privacidade/pedidos', { body: pedido() });
    assert.equal(r.status, 201, `valor ${JSON.stringify(ruim)}`);
    assert.ok(!('contato' in r.body), `valor inválido ${JSON.stringify(ruim)} vazou`);
  }
});

test('erro: envio inválido devolve 400 sem contato, mesmo com a variável definida', async () => {
  process.env.PRIVACY_CONTACT_EMAIL = CONTATO;
  const r = await call('POST', '/api/privacidade/pedidos', { body: pedido({ nome: 'A' }) });
  assert.equal(r.status, 400);
  assert.ok(r.body.error);
  assert.ok(!('contato' in r.body));
  assert.ok(!String(r.raw).includes(CONTATO));
});
