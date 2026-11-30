/*
  LGPD: exclusão completa (biometria) e consentimento do campo "acessibilidade" (dado de saúde),
  mais a busca de e-mail sem curinga e a senha mínima do aluno criado pelo painel.
  Executa in-process com banco local temporário.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-lgpd-consent-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-lgpd@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-lgpd-12345';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-lgpd-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

const RAIZ = path.join(__dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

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

const login = async (email, password) => (await call('POST', '/api/login', { body: { email, password } })).body.token;
const biometriasDe = async (query) => (await db.sbFetch('biometrias', { query })) || [];

let academiaA;
let academiaB;
let tokenA;
let tokenB;

before(async () => {
  await db.initDb();
  resetRateLimits();
  academiaA = await db.createAcademyWithAdmin({
    academyName: 'Academia LGPD A', ownerName: 'Dona A', ownerEmail: 'dona-lgpd-a@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  academiaB = await db.createAcademyWithAdmin({
    academyName: 'Academia LGPD B', ownerName: 'Dono B', ownerEmail: 'dono-lgpd-b@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Dourados', uf: 'MS'
  });
  tokenA = await login('dona-lgpd-a@teste.com', 'senha123');
  tokenB = await login('dono-lgpd-b@teste.com', 'senha123');
});

async function criarAluno(token, email, extra = {}) {
  const r = await call('POST', '/api/members', {
    token,
    body: { name: 'Aluno Teste', email, password: 'senha123', plan: 'Mensal', status: 'Ativo', ...extra }
  });
  assert.equal(r.status, 201, `criar ${email}: ${r.raw}`);
  return r.body;
}

// ── 1. Biometria órfã na exclusão ─────────────────────────────────────────
test('feliz: excluir o aluno apaga as biometrias dele e preserva as de outros alunos', async () => {
  const a = await criarAluno(tokenA, 'bio-a@teste.com');
  const b = await criarAluno(tokenA, 'bio-b@teste.com');
  const userA = await db.getUserByEmail('bio-a@teste.com');
  const userB = await db.getUserByEmail('bio-b@teste.com');
  for (const [cred, u] of [['cred-a1', userA], ['cred-a2', userA], ['cred-b1', userB]]) {
    await db.sbFetch('biometrias', { method: 'POST', body: { credential_id: cred, public_key: 'pk', user_id: u.id, academy_id: academiaA.id, label: 'Celular' } });
  }

  const r = await call('DELETE', `/api/members/${a.id}`, { token: tokenA });
  assert.equal(r.status, 200);

  assert.deepEqual(await biometriasDe(`user_id=eq.${userA.id}`), [], 'biometria do aluno excluído permaneceu');
  assert.equal((await biometriasDe(`user_id=eq.${userB.id}`)).length, 1, 'biometria de outro aluno foi apagada');
  assert.equal(await db.getUserById(userA.id), null, 'o login (e a coluna legada biometric_credential_id) deve sumir');
  assert.ok(b.id);
});

test('feliz: excluir a academia apaga todas as biometrias dela e preserva as de outra academia', async () => {
  const c = await criarAluno(tokenB, 'bio-c@teste.com');
  const userC = await db.getUserByEmail('bio-c@teste.com');
  const admin = await db.getUserByEmail('dono-lgpd-b@teste.com');
  await db.sbFetch('biometrias', { method: 'POST', body: { credential_id: 'cred-c1', public_key: 'pk', user_id: userC.id, academy_id: academiaB.id } });
  await db.sbFetch('biometrias', { method: 'POST', body: { credential_id: 'cred-adm', public_key: 'pk', user_id: admin.id, academy_id: academiaB.id } });
  // linha sem academy_id (legado): precisa sumir pelo user_id
  await db.sbFetch('biometrias', { method: 'POST', body: { credential_id: 'cred-legado', public_key: 'pk', user_id: userC.id } });
  const restante = await db.getUserByEmail('bio-b@teste.com');
  await db.sbFetch('biometrias', { method: 'POST', body: { credential_id: 'cred-outra', public_key: 'pk', user_id: restante.id, academy_id: academiaA.id } });

  await db.deleteAcademy(academiaB.id);

  assert.deepEqual(await biometriasDe(`academy_id=eq.${academiaB.id}`), []);
  assert.deepEqual(await biometriasDe(`user_id=eq.${userC.id}`), [], 'linha legada sem academy_id permaneceu');
  const deA = (await biometriasDe(`academy_id=eq.${academiaA.id}`)).map((r) => r.credential_id).sort();
  assert.deepEqual(deA, ['cred-b1', 'cred-outra'], 'biometria de outra academia foi apagada');
  assert.ok(c.id);
});

test('borda: excluir aluno sem nenhuma biometria (ou sem a tabela) não falha', async () => {
  const d = await criarAluno(tokenA, 'sem-bio@teste.com');
  const r = await call('DELETE', `/api/members/${d.id}`, { token: tokenA });
  assert.equal(r.status, 200);
});

// ── 2. Consentimento do campo acessibilidade ───────────────────────────────
test('erro: acessibilidade preenchida sem o consentimento é recusada (400) no cadastro e na edição', async () => {
  const semFlag = await call('POST', '/api/members', {
    token: tokenA,
    body: { name: 'Sem Consent', email: 'semconsent@teste.com', password: 'senha123', accessibilityNeeds: 'Cadeira de rodas' }
  });
  assert.equal(semFlag.status, 400);
  assert.match(semFlag.body.error, /autoriz|consentimento/i);
  assert.equal(await db.getUserByEmail('semconsent@teste.com'), null, 'nada pode ser gravado quando recusa');

  const flagFalso = await call('POST', '/api/members', {
    token: tokenA,
    body: { name: 'Flag Falso', email: 'flagfalso@teste.com', password: 'senha123', accessibilityNeeds: 'Baixa visão', accessibilityConsent: 'true' }
  });
  assert.equal(flagFalso.status, 400, 'só o booleano true vale como consentimento');

  const ok = await criarAluno(tokenA, 'edita-consent@teste.com');
  const put = await call('PUT', `/api/members/${ok.id}`, { token: tokenA, body: { accessibilityNeeds: 'Cadeira de rodas' } });
  assert.equal(put.status, 400);
  const lista = (await call('GET', '/api/members', { token: tokenA })).body;
  assert.equal(lista.find((m) => m.id === ok.id).accessibilityNeeds, 'Nenhuma informada');
});

test('feliz: com o consentimento a acessibilidade é gravada; vazia ou "Nenhuma informada" dispensam o flag', async () => {
  const com = await criarAluno(tokenA, 'com-consent@teste.com', { accessibilityNeeds: 'Cadeira de rodas', accessibilityConsent: true });
  assert.equal(com.accessibilityNeeds, 'Cadeira de rodas');

  await criarAluno(tokenA, 'vazio-consent@teste.com', { accessibilityNeeds: '   ' });
  await criarAluno(tokenA, 'nenhuma-consent@teste.com', { accessibilityNeeds: 'Nenhuma informada' });

  const put = await call('PUT', `/api/members/${com.id}`, { token: tokenA, body: { accessibilityNeeds: 'Baixa visão', accessibilityConsent: true } });
  assert.equal(put.status, 200);
  assert.equal(put.body.accessibilityNeeds, 'Baixa visão');

  const limpa = await call('PUT', `/api/members/${com.id}`, { token: tokenA, body: { accessibilityNeeds: '' } });
  assert.equal(limpa.status, 200, 'apagar o dado nunca exige consentimento');
  assert.equal(limpa.body.accessibilityNeeds, 'Nenhuma informada');
});

test('portal do aluno: PUT /api/aluno/perfil exige o consentimento para acessibilidade preenchida', async () => {
  await criarAluno(tokenA, 'portal-consent@teste.com');
  const tokenAluno = await login('portal-consent@teste.com', 'senha123');
  const base = { name: 'Aluno Portal', phone: '67999990000' };

  const semFlag = await call('PUT', '/api/aluno/perfil', { token: tokenAluno, body: { ...base, accessibilityNeeds: 'Baixa visão' } });
  assert.equal(semFlag.status, 400);

  const comFlag = await call('PUT', '/api/aluno/perfil', { token: tokenAluno, body: { ...base, accessibilityNeeds: 'Baixa visão', accessibilityConsent: true } });
  assert.equal(comFlag.status, 200);
  assert.equal(comFlag.body.accessibilityNeeds, 'Baixa visão');

  const vazio = await call('PUT', '/api/aluno/perfil', { token: tokenAluno, body: { ...base, accessibilityNeeds: '' } });
  assert.equal(vazio.status, 200);
});

test('telas: o campo mostra a finalidade e tem a caixa de consentimento (painel, edição e portal)', () => {
  const FINALIDADE = 'Dado de saúde, opcional: usado só para orientar o treino.';
  const CONSENT = 'Autorizo o uso desta informação para adaptar meu treino';
  const CONSENT_GESTOR = 'O aluno autorizou o uso desta informação para adaptar o treino';
  const admin = ler('frontend/public/admin.html');
  const aluno = ler('frontend/public/aluno.html');
  const editar = ler('frontend/public/admin-aluno-editar.js');
  for (const [nome, src] of [['admin.html', admin], ['aluno.html', aluno], ['admin-aluno-editar.js', editar]]) {
    assert.ok(src.includes(FINALIDADE), `${nome} sem o texto de finalidade`);
    // O painel do gestor e o formulário de edição falam na terceira pessoa; o portal do aluno, na primeira.
    assert.ok(src.includes(nome === 'aluno.html' ? CONSENT : CONSENT_GESTOR), `${nome} sem a caixa de consentimento`);
  }
  assert.match(admin, /id="memAccessConsent"[^>]*type="checkbox"|type="checkbox"[^>]*id="memAccessConsent"/);
  assert.match(aluno, /id="perfilAccessConsent"[^>]*type="checkbox"|type="checkbox"[^>]*id="perfilAccessConsent"/);
  assert.match(ler('frontend/public/aluno-perfil.js'), /accessibilityConsent/);
  assert.match(editar, /accessibilityConsent/);
});

// ── 4. Busca de e-mail sem curinga ─────────────────────────────────────────
test('borda: a_c@x.com e abc@x.com não colidem na criação, e o código não usa ilike para e-mail', async () => {
  await criarAluno(tokenA, 'abc@curinga.com');
  const r = await call('POST', '/api/members', { token: tokenA, body: { name: 'Underscore', email: 'a_c@curinga.com', password: 'senha123' } });
  assert.equal(r.status, 201, 'a_c@ não pode colidir com abc@');
  const dup = await call('POST', '/api/members', { token: tokenA, body: { name: 'Dup', email: 'A_C@curinga.com', password: 'senha123' } });
  assert.equal(dup.status, 409, 'o mesmo e-mail (caixa diferente) continua duplicado');

  assert.doesNotMatch(ler('backend/db.js'), /email=ilike/, 'PostgREST trata _ e % como curingas');
});

// ── 5. Senha mínima ────────────────────────────────────────────────────────
test('erro/feliz: senha de 7 caracteres é recusada no cadastro e 8 é aceita', async () => {
  const curta = await call('POST', '/api/members', { token: tokenA, body: { name: 'Senha Curta', email: 'curta@teste.com', password: '1234567' } });
  assert.equal(curta.status, 400);
  assert.match(curta.body.error, /8 caracteres/);
  assert.equal(await db.getUserByEmail('curta@teste.com'), null);
  const lista = (await call('GET', '/api/members', { token: tokenA })).body;
  assert.ok(!lista.some((m) => m.email === 'curta@teste.com'), 'o aluno não pode ser criado pela metade');

  const ok = await call('POST', '/api/members', { token: tokenA, body: { name: 'Senha Ok', email: 'seis@teste.com', password: '12345678' } });
  assert.equal(ok.status, 201);
  assert.ok(await db.getUserByEmail('seis@teste.com'));
});
