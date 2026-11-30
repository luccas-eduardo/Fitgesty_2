/*
  Busca de alunos (/api/members?q=...): caracteres de filtro do PostgREST são neutralizados
  e a resposta nunca sai da academia do token. Regressão: o DELETE com curinga por e-mail
  não existe mais. Executa in-process com banco local temporário.
  Cenários: feliz (busca por nome), borda (caracteres especiais) e erro (curinga/ids estranhos).
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-filtro-membros-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-filtro@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-filtro-12345';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-filtro-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

let ipSeq = 700;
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

let tokenA, tokenB, academiaA, academiaB;
let idsA = [];
let idsB = [];

async function login(email) {
  return (await call('POST', '/api/login', { body: { email, password: 'senha123' } })).body.token;
}

before(async () => {
  await db.initDb();
  resetRateLimits();
  academiaA = await db.createAcademyWithAdmin({
    academyName: 'Academia Filtro A', ownerName: 'Dono A', ownerEmail: 'dono-a@filtro.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  academiaB = await db.createAcademyWithAdmin({
    academyName: 'Academia Filtro B', ownerName: 'Dono B', ownerEmail: 'dono-b@filtro.com',
    password: 'senha123', plan: 'Pro', cidade: 'Dourados', uf: 'MS'
  });
  tokenA = await login('dono-a@filtro.com');
  tokenB = await login('dono-b@filtro.com');
  for (const [tk, ids, sufixo] of [[tokenA, idsA, 'a'], [tokenB, idsB, 'b']]) {
    for (const nome of ['Maria Silva', 'Joao Souza']) {
      const r = await call('POST', '/api/members', {
        token: tk,
        body: { name: `${nome} ${sufixo.toUpperCase()}`, email: `${nome.split(' ')[0].toLowerCase()}-${sufixo}@filtro.com`, plan: 'Mensal', status: 'Ativo' }
      });
      assert.equal(r.status, 201);
      ids.push(r.body.id);
    }
  }
});

const busca = (token, q) => call('GET', `/api/members?q=${encodeURIComponent(q)}`, { token });
const todosDaAcademiaA = (lista) => lista.every(m => idsA.includes(m.id));

test('feliz: busca por nome normal acha o aluno da própria academia e só dela', async () => {
  const r = await busca(tokenA, 'maria');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.map(m => m.id), [idsA[0]]);
  const porEmail = await busca(tokenA, 'joao-a');
  assert.deepEqual(porEmail.body.map(m => m.id), [idsA[1]]);
  const semQ = await call('GET', '/api/members', { token: tokenA });
  assert.equal(semQ.body.length, 2);
});

test('borda: q = "x),id.neq.0" não injeta filtro nem vaza alunos de outra academia', async () => {
  const r = await busca(tokenA, 'x),id.neq.0');
  assert.ok([200, 400].includes(r.status), `status ${r.status}`);
  if (r.status === 200) {
    assert.ok(Array.isArray(r.body));
    assert.ok(todosDaAcademiaA(r.body), 'só alunos da academia A');
    assert.equal(r.body.length, 0, 'a injeção não pode ampliar o resultado');
  }
});

test('borda: q = "a,b" é tratado como texto, sem quebrar', async () => {
  const r = await busca(tokenA, 'a,b');
  assert.ok([200, 400].includes(r.status), `status ${r.status}`);
  if (r.status === 200) assert.ok(todosDaAcademiaA(r.body));
});

test('erro: q = "*" e só parênteses não viram curinga total e nunca dão 500', async () => {
  for (const q of ['*', '()', '***', '),(', 'a*b']) {
    const r = await busca(tokenA, q);
    assert.ok([200, 400].includes(r.status), `q=${q} status ${r.status}`);
    if (r.status === 200) assert.ok(todosDaAcademiaA(r.body), `q=${q} saiu da academia`);
  }
  const estrela = await busca(tokenA, '*');
  if (estrela.status === 200) assert.ok(estrela.body.length <= 2);
});

test('dono B não enxerga alunos de A mesmo com busca que coincide com os nomes', async () => {
  const r = await busca(tokenB, 'Maria');
  assert.equal(r.status, 200);
  assert.ok(r.body.every(m => idsB.includes(m.id)));
  assert.ok(!r.body.some(m => idsA.includes(m.id)));
});

test('regressão: DELETE com curinga por e-mail não remove alunos de outra academia', async () => {
  for (const alvo of ['*', '*@filtro.com', 'maria-b@filtro.com', 'ilike.*']) {
    const r = await call('DELETE', `/api/members/${encodeURIComponent(alvo)}`, { token: tokenA });
    assert.ok(r.status >= 400 && r.status < 500, `alvo ${alvo}: status ${r.status}`);
  }
  const outro = await call('DELETE', `/api/members/${idsB[0]}`, { token: tokenA });
  assert.equal(outro.status, 403, 'id de outra academia é recusado');
  const viaQuery = await call('DELETE', '/api/members?email=ilike.*', { token: tokenA });
  assert.ok(viaQuery.status >= 400 && viaQuery.status < 500, `status ${viaQuery.status}`);

  const restantesB = (await call('GET', '/api/members', { token: tokenB })).body;
  assert.deepEqual(restantesB.map(m => m.id).sort(), [...idsB].sort(), 'academia B intacta');
  const restantesA = (await call('GET', '/api/members', { token: tokenA })).body;
  assert.equal(restantesA.length, 2, 'academia A intacta');
});
