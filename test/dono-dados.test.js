/*
  Dados do dono no servidor: planos (nome, preço e duração), vencimento do aluno e
  validação que impede "salvo" falso. Executa in-process com banco local temporário.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-dono-dados-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-dono@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-dono-12345';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-dono-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

let ipSeq = 500;
const novoIp = () => `10.6.0.${++ipSeq}`;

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

let tokenDono;

before(async () => {
  await db.initDb();
  resetRateLimits();
  await db.createAcademyWithAdmin({
    academyName: 'Academia Dono Dados', ownerName: 'Dono Dados', ownerEmail: 'dono-dados@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  tokenDono = (await call('POST', '/api/login', { body: { email: 'dono-dados@teste.com', password: 'senha123' } })).body.token;
});

test('planos: o formato antigo (precoMensal...) é recusado com 400 e nada é salvo', async () => {
  const r = await call('PUT', '/api/financeiro', { token: tokenDono, body: { precoMensal: 777, precoEstudante: 91, precoPremium: 181 } });
  assert.equal(r.status, 400, 'não pode mais responder 200 sem salvar');
  const atual = (await call('GET', '/api/financeiro', { token: tokenDono })).body;
  assert.ok(!atual.planos.some(p => p.preco === 777), 'o preço não deve ter mudado');
});

test('planos: lista com nome, preço e duração é salva e volta na consulta', async () => {
  const planos = [
    { id: 'mensal', nome: 'Mensal', preco: 129.9, dias: 30 },
    { id: 'trimestral', nome: 'Trimestral', preco: 329, dias: 90 }
  ];
  const r = await call('PUT', '/api/financeiro', { token: tokenDono, body: { planos } });
  assert.equal(r.status, 200);
  const lido = (await call('GET', '/api/financeiro', { token: tokenDono })).body.planos;
  assert.equal(lido[0].preco, 129.9);
  assert.equal(lido[1].dias, 90, 'a duração em dias é persistida');
});

test('planos: duração zero, nome vazio ou lista vazia são recusados', async () => {
  assert.equal((await call('PUT', '/api/financeiro', { token: tokenDono, body: { planos: [{ id: 'x', nome: 'X', preco: 10, dias: 0 }] } })).status, 400);
  assert.equal((await call('PUT', '/api/financeiro', { token: tokenDono, body: { planos: [{ id: 'x', nome: '  ', preco: 10, dias: 30 }] } })).status, 400);
  assert.equal((await call('PUT', '/api/financeiro', { token: tokenDono, body: { planos: [] } })).status, 400);
});

test('vencimento: o aluno guarda a data do plano no servidor, e ela pode ser trocada ou limpa', async () => {
  const criado = await call('POST', '/api/members', { token: tokenDono, body: { name: 'Aluno Vencimento', email: 'venc-dono@teste.com', plan: 'Mensal', status: 'Ativo', planEndDate: '2026-12-31' } });
  assert.equal(criado.status, 201);
  const id = criado.body.id;
  const lista = (await call('GET', '/api/members', { token: tokenDono })).body;
  assert.equal(lista.find(m => m.id === id).planEndDate, '2026-12-31');

  const troca = await call('PUT', `/api/members/${id}`, { token: tokenDono, body: { planEndDate: '2027-02-28' } });
  assert.equal(troca.status, 200);
  assert.equal((await call('GET', '/api/members', { token: tokenDono })).body.find(m => m.id === id).planEndDate, '2027-02-28');

  const limpa = await call('PUT', `/api/members/${id}`, { token: tokenDono, body: { planEndDate: '' } });
  assert.equal(limpa.status, 200);
  assert.equal((await call('GET', '/api/members', { token: tokenDono })).body.find(m => m.id === id).planEndDate, null);
});

test('vencimento: data inválida é recusada com 400 na criação e na edição', async () => {
  const ruim = await call('POST', '/api/members', { token: tokenDono, body: { name: 'Aluno Ruim', email: 'ruim-dono@teste.com', plan: 'Mensal', status: 'Ativo', planEndDate: '31/12/2026' } });
  assert.equal(ruim.status, 400);
  const criado = await call('POST', '/api/members', { token: tokenDono, body: { name: 'Aluno Ok', email: 'ok-dono@teste.com', plan: 'Mensal', status: 'Ativo' } });
  const edit = await call('PUT', `/api/members/${criado.body.id}`, { token: tokenDono, body: { planEndDate: '2026-13-40' } });
  assert.equal(edit.status, 400);
});

test('painel do dono: não grava mais planos nem vencimentos no navegador', () => {
  const arquivos = ['admin.js', 'admin-alunos.js', 'admin-painel.js'];
  for (const f of arquivos) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', f), 'utf8');
    assert.doesNotMatch(src, /localStorage\.setItem\(\s*(PLANOS_ADMIN_KEY|VENCIMENTOS_ALUNOS_KEY)/, `${f} grava no navegador`);
    assert.doesNotMatch(src, /precoMensal: statePlanos/, `${f} ainda envia o formato antigo`);
  }
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'admin-alunos.js'), 'utf8'), /async function migrarDadosLocaisDoDono/);
});
