/*
  Telefone opcional na edição do aluno: o cadastro aceita aluno sem telefone, então a edição
  não pode exigir telefone só para mudar a situação (ex.: inativar). Cobre a regra do painel
  (montarPayload, executado em um contexto vm sem DOM) e o servidor (PUT /api/members/:id).
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-telefone-opcional-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-fone@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-fone-12345';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-fone-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

// ── painel: lógica pura de montagem do corpo do PUT ───────────────────────
function carregarPainel() {
  const janela = {};
  const ctx = vm.createContext({ window: janela, document: { getElementById: () => null, createElement: () => ({}) } });
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'admin-aluno-editar.js'), 'utf8');
  vm.runInContext(src, ctx);
  return janela.FGAdminEditarAluno;
}

const valores = (extra = {}) => ({
  nome: 'Aluno Sem Fone', email: 'sem-fone@teste.com', phone: '', plan: 'Mensal', planEndDate: null,
  status: 'Ativo', accessibilityNeeds: '', accessibilityConsent: false, password: '', ...extra
});
const original = (extra = {}) => ({ phone: '', accessibilityNeeds: 'Nenhuma informada', ...extra });

test('feliz: aluno sem telefone pode ser inativado (o corpo não leva phone)', () => {
  const { montarPayload } = carregarPainel();
  const r = montarPayload(valores({ status: 'Inativo' }), original());
  assert.equal(r.erro, undefined);
  assert.equal(r.body.status, 'Inativo');
  assert.equal('phone' in r.body, false);
  assert.equal('accessibilityNeeds' in r.body, false, 'acessibilidade intacta não é reenviada');
});

test('feliz: telefone preenchido e válido é enviado', () => {
  const { montarPayload } = carregarPainel();
  const r = montarPayload(valores({ phone: '(67) 99999-0000' }), original());
  assert.equal(r.erro, undefined);
  assert.equal(r.body.phone, '(67) 99999-0000');
});

test('erro: telefone preenchido e inválido continua sendo recusado', () => {
  const { montarPayload } = carregarPainel();
  for (const ruim of ['123', '(67) 9999-00000000', 'abc']) {
    const r = montarPayload(valores({ phone: ruim }), original());
    assert.equal(r.erro.campo, 'edAlunoFone', ruim);
    assert.match(r.erro.msg, /10 ou 11 dígitos/);
  }
});

test('borda: apagar um telefone que já existia é recusado (não vira "salvo" falso)', () => {
  const { montarPayload } = carregarPainel();
  const r = montarPayload(valores({ phone: '' }), original({ phone: '67999990000' }));
  assert.equal(r.erro.campo, 'edAlunoFone');
});

test('borda: nome, e-mail e senha continuam validados', () => {
  const { montarPayload } = carregarPainel();
  assert.equal(montarPayload(valores({ nome: 'A' }), original()).erro.campo, 'edAlunoNome');
  assert.equal(montarPayload(valores({ email: 'xx' }), original()).erro.campo, 'edAlunoEmail');
  assert.equal(montarPayload(valores({ password: '12345' }), original()).erro.campo, 'edAlunoSenha');
  assert.equal(montarPayload(valores({ password: '123456' }), original()).body.password, '123456');
});

test('consentimento: acessibilidade alterada exige a caixa; sem alteração não exige', () => {
  const { montarPayload } = carregarPainel();
  const semCaixa = montarPayload(valores({ accessibilityNeeds: 'Cadeira de rodas' }), original());
  assert.equal(semCaixa.erro.campo, 'edAlunoAcessConsent');

  const comCaixa = montarPayload(valores({ accessibilityNeeds: 'Cadeira de rodas', accessibilityConsent: true }), original());
  assert.equal(comCaixa.body.accessibilityNeeds, 'Cadeira de rodas');
  assert.equal(comCaixa.body.accessibilityConsent, true);

  // já gravado e sem mudança: inativar não obriga a reconsentir
  const igual = montarPayload(valores({ accessibilityNeeds: 'Cadeira de rodas', status: 'Inativo' }), original({ accessibilityNeeds: 'Cadeira de rodas' }));
  assert.equal(igual.erro, undefined);
  assert.equal('accessibilityNeeds' in igual.body, false);

  // apagar o dado não exige consentimento e é enviado
  const apaga = montarPayload(valores({ accessibilityNeeds: '' }), original({ accessibilityNeeds: 'Cadeira de rodas' }));
  assert.equal(apaga.erro, undefined);
  assert.equal(apaga.body.accessibilityNeeds, '');
});

test('painel: o formulário de cadastro não exige telefone e pede senha de 6 caracteres', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'admin.html'), 'utf8');
  const fone = html.match(/<input[^>]*id="memPhone"[^>]*>/)[0];
  assert.doesNotMatch(fone, /\brequired\b/);
  const senha = html.match(/<input[^>]*id="memPassword"[^>]*>/)[0];
  assert.match(senha, /minlength="6"/);
});

// ── servidor ───────────────────────────────────────────────────────────────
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

let token;
before(async () => {
  await db.initDb();
  resetRateLimits();
  await db.createAcademyWithAdmin({
    academyName: 'Academia Fone', ownerName: 'Dona Fone', ownerEmail: 'dona-fone@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  token = (await call('POST', '/api/login', { body: { email: 'dona-fone@teste.com', password: 'senha123' } })).body.token;
});

test('servidor: aluno cadastrado sem telefone é inativado só com o status', async () => {
  const criado = await call('POST', '/api/members', { token, body: { name: 'Sem Telefone', email: 'sem-tel@teste.com', password: 'senha123' } });
  assert.equal(criado.status, 201);
  const r = await call('PUT', `/api/members/${criado.body.id}`, { token, body: { status: 'Inativo' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'Inativo');
});

test('servidor: phone vazio num aluno sem telefone é ignorado; telefone inválido é recusado', async () => {
  const criado = await call('POST', '/api/members', { token, body: { name: 'Sem Telefone 2', email: 'sem-tel2@teste.com', password: 'senha123' } });
  const vazio = await call('PUT', `/api/members/${criado.body.id}`, { token, body: { phone: '', status: 'Pendente' } });
  assert.equal(vazio.status, 200);
  const ruim = await call('PUT', `/api/members/${criado.body.id}`, { token, body: { phone: '123' } });
  assert.equal(ruim.status, 400);
  const bom = await call('PUT', `/api/members/${criado.body.id}`, { token, body: { phone: '(67) 99999-0000' } });
  assert.equal(bom.status, 200);
  const apagar = await call('PUT', `/api/members/${criado.body.id}`, { token, body: { phone: '' } });
  assert.equal(apagar.status, 400, 'não se apaga um telefone já cadastrado');
});
