/*
  Oráculo de existência em POST /api/webauthn/login-options (LGPD) e demais ajustes da rota de biometria.
  Cobre: forma idêntica da resposta (com e sem conta/credencial), identificador sintético estável,
  resultado igual com vários alunos no mesmo e-mail e recusa de academia suspensa (chamando o handler direto).
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-oraculo-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-or@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-or-12345';
delete process.env.WEBAUTHN_RP_ID;
delete process.env.WEBAUTHN_ORIGIN;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-or-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const auth = require('../backend/auth');
const http = require('../backend/http-utils');
const webauthn = require('../backend/webauthn');
const biometriaStore = require('../backend/biometria-store');
const biometricRoutes = require('../backend/routes/biometric-routes');

const SENHA = 'senha-or-12345';
let ipSeq = 1;
const novoIp = () => `10.60.0.${++ipSeq}`;

// Chama o handler da rota direto (sem passar pelo middleware do server.js).
async function chamar(method, pathname, { token, body, ip = novoIp() } = {}) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  const req = Readable.from(payload ? [Buffer.from(payload)] : []);
  req.method = method;
  req.url = pathname;
  req.socket = { remoteAddress: ip };
  req.headers = { host: 'localhost:3000', 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/130.0' };
  if (token) req.headers.authorization = `Bearer ${token}`;
  return new Promise((resolve, reject) => {
    const res = {
      req, headersSent: false, _headers: {},
      setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
      getHeader(k) { return this._headers[k.toLowerCase()]; },
      writeHead(status, h = {}) { this.status = status; for (const [k, v] of Object.entries(h)) this._headers[k.toLowerCase()] = v; this.headersSent = true; },
      end(data) {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch { /* texto */ }
        resolve({ status: this.status, body: parsed });
      }
    };
    biometricRoutes.handle({ req, res, pathname, method }).then(ok => {
      if (!ok) reject(new Error('rota não tratada'));
    }, reject);
    setTimeout(() => reject(new Error(`timeout ${method} ${pathname}`)), 5000).unref();
  });
}

const optionsPara = (email) => chamar('POST', '/api/webauthn/login-options', { body: { email } });
const dados = {};

before(async () => {
  await db.initDb();
  const acad = await db.createAcademyWithAdmin({
    academyName: 'Academia Oraculo', ownerName: 'Dono Or', ownerEmail: 'dono-or@teste.com', password: SENHA, plan: 'Pro'
  });
  dados.acadId = acad.id;
  dados.comBio = await db.insertMemberWithLogin(acad.id, { name: 'Com Bio', email: 'com-bio-or@teste.com', password: SENHA, status: 'Ativo' });
  dados.semBio = await db.insertMemberWithLogin(acad.id, { name: 'Sem Bio', email: 'sem-bio-or@teste.com', password: SENHA, status: 'Ativo' });
  dados.credA = webauthn.bufferToBase64url(crypto.randomBytes(32));
  dados.credB = webauthn.bufferToBase64url(crypto.randomBytes(32));
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const spki = webauthn.bufferToBase64url(publicKey.export({ format: 'der', type: 'spki' }));
  const user = await db.getUserByEmail('com-bio-or@teste.com');
  dados.userId = user.id;
  await biometriaStore.registrarCredencial({
    credentialId: dados.credA, userId: user.id, academyId: acad.id, label: 'A', publicKey: spki, alg: -7, signCount: 0,
    userHandle: crypto.randomBytes(32).toString('base64url')
  });
  dados.spki = spki;
  const sessaoAluno = await db.getUserByEmail('sem-bio-or@teste.com');
  dados.tokenSemBio = auth.generateToken({
    userId: sessaoAluno.id, academyId: acad.id, memberId: sessaoAluno.memberId, name: 'Sem Bio',
    academyName: 'Academia Oraculo', role: 'aluno', amr: 'pwd', isDemo: false
  });
});

after(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });

beforeEach(() => {
  biometricRoutes.resetChallenges();
  http.clearAcademyStatusCache();
});

const formaDe = (b) => ({
  chaves: Object.keys(b).sort(),
  allowChaves: b.allowCredentials.map(c => Object.keys(c).sort().join(',')),
  tipos: b.allowCredentials.map(c => c.type),
  tamanhos: b.allowCredentials.map(c => c.id.length)
});

// FELIZ
test('e-mail inexistente e e-mail sem biometria devolvem a mesma forma, com ids sintéticos', async () => {
  const inexistente = await optionsPara('ninguem-or@teste.com');
  const semBio = await optionsPara('sem-bio-or@teste.com');
  assert.equal(inexistente.status, 200);
  assert.equal(semBio.status, 200);
  assert.equal(inexistente.body.allowCredentials.length, 5);
  assert.equal(semBio.body.allowCredentials.length, 5);
  assert.deepEqual(formaDe(inexistente.body), formaDe(semBio.body));
  assert.notDeepEqual(inexistente.body.allowCredentials.map(c => c.id), semBio.body.allowCredentials.map(c => c.id));
});

test('e-mail com biometria devolve a credencial real, com a mesma forma e tamanho do sintético', async () => {
  const real = await optionsPara('com-bio-or@teste.com');
  const falso = await optionsPara('ninguem-or@teste.com');
  assert.equal(real.status, 200);
  assert.ok(real.body.allowCredentials.some(c => c.id === dados.credA));
  assert.equal(real.body.allowCredentials.length, 5);
  assert.deepEqual(formaDe(real.body), formaDe(falso.body));
});

// BORDA
test('o id sintético é estável para o mesmo e-mail (inclusive com caixa e espaços) e nunca é credencial real', async () => {
  const a = await optionsPara('ninguem-or@teste.com');
  const b = await optionsPara('  NINGUEM-OR@Teste.com ');
  assert.deepEqual(a.body.allowCredentials, b.body.allowCredentials);
  for (const { id } of a.body.allowCredentials) {
    assert.equal(await biometriaStore.buscarPorCredentialId(id), null);
    assert.equal(webauthn.base64urlToBuffer(id).length, 32);
  }
});

test('resultado idêntico com mais de um aluno no mesmo e-mail (credenciais reunidas)', async () => {
  const user = await db.getUserById(dados.userId);
  const usuarios = typeof db.getUsersByEmail === 'function' ? await db.getUsersByEmail(user.email) : [user];
  const esperado = [];
  for (const u of usuarios.filter(x => x && x.role === 'aluno')) {
    for (const c of await biometriaStore.listarAtivasPorUsuario(u.id)) esperado.push(c.credentialId);
  }
  const r = await optionsPara('com-bio-or@teste.com');
  const ids = r.body.allowCredentials.map(c => c.id);
  for (const id of esperado) assert.ok(ids.includes(id));
  assert.equal(ids.length, 5);
  assert.ok(esperado.includes(dados.credA));
});

test('duas passkeys continuam mostrando o mesmo número de entradas (o teto)', async () => {
  const user = await db.getUserById(dados.userId);
  await biometriaStore.registrarCredencial({
    credentialId: dados.credB, userId: user.id, academyId: dados.acadId, label: 'B', publicKey: dados.spki, alg: -7, signCount: 0,
    userHandle: crypto.randomBytes(32).toString('base64url')
  });
  const r = await optionsPara('com-bio-or@teste.com');
  assert.equal(r.body.allowCredentials.length, 5);
  assert.ok(r.body.allowCredentials.some(c => c.id === dados.credB));
});

// ERRO
test('e-mail inválido continua recusado com 400', async () => {
  const r = await optionsPara('sem-arroba');
  assert.equal(r.status, 400);
});

test('academia suspensa recebe 403 em cadastro (options e verify) e listagem', async () => {
  await db.updateAcademyStatus(dados.acadId, 'Suspensa');
  http.clearAcademyStatusCache();
  try {
    for (const [m, p] of [
      ['POST', '/api/webauthn/register-options'],
      ['POST', '/api/webauthn/register-verify'],
      ['GET', '/api/webauthn/credenciais'],
      ['DELETE', '/api/webauthn/credenciais/qualquer-id']
    ]) {
      const r = await chamar(m, p, { token: dados.tokenSemBio, body: m === 'POST' ? {} : undefined });
      assert.equal(r.status, 403, `${m} ${p} deveria recusar academia suspensa`);
    }
  } finally {
    await db.updateAcademyStatus(dados.acadId, 'Ativa');
    http.clearAcademyStatusCache();
  }
  const ok = await chamar('GET', '/api/webauthn/credenciais', { token: dados.tokenSemBio });
  assert.equal(ok.status, 200);
});
