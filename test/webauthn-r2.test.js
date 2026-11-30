/*
  R2 / B1: o cadastro de credencial WebAuthn exige a senha atual do aluno no corpo
  (register-options e register-verify). Sem senha ou com senha errada: 401 genérico.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-webauthn-r2-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-r2@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-r2-12345';
delete process.env.WEBAUTHN_RP_ID;
delete process.env.WEBAUTHN_ORIGIN;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-wa-r2-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const webauthn = require('../backend/webauthn');
const biometricRoutes = require('../backend/routes/biometric-routes');
const biometriaStore = require('../backend/biometria-store');
const { server, resetRateLimits } = require('../backend/server');

const SENHA = 'senha-r2-12345';
const ORIGIN = 'http://localhost:3000';
let ipSeq = 1;
const novoIp = () => `10.60.0.${++ipSeq}`;

function call(method, url, { token, body, ip = novoIp() } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = Readable.from(payload ? [Buffer.from(payload)] : []);
    req.method = method;
    req.url = url;
    req.socket = { remoteAddress: ip };
    req.headers = { host: 'localhost:3000', 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/130.0' };
    if (token) req.headers.authorization = `Bearer ${token}`;
    const res = {
      req, headersSent: false, _headers: {},
      setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
      getHeader(k) { return this._headers[k.toLowerCase()]; },
      writeHead(status, h = {}) { this.status = status; Object.assign(this._headers, h); this.headersSent = true; },
      end(data) {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch { /* texto */ }
        resolve({ status: this.status, body: parsed, raw: data });
      }
    };
    server.emit('request', req, res);
    setTimeout(() => reject(new Error(`timeout ${method} ${url}`)), 5000).unref();
  });
}

function novoAutenticador() {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const credIdBuf = crypto.randomBytes(32);
  return {
    credIdBuf,
    credId: webauthn.bufferToBase64url(credIdBuf),
    spkiB64: webauthn.bufferToBase64url(publicKey.export({ format: 'der', type: 'spki' }))
  };
}

function corpoVerify(aut, challenge, extra = {}) {
  const rpHash = crypto.createHash('sha256').update('localhost').digest();
  const header = Buffer.alloc(37);
  rpHash.copy(header, 0);
  header[32] = 0x01 | 0x04 | 0x40;
  const len = Buffer.alloc(2);
  len.writeUInt16BE(aut.credIdBuf.length, 0);
  const authData = Buffer.concat([header, Buffer.alloc(16, 0xaa), len, aut.credIdBuf]);
  const cd = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin: ORIGIN, crossOrigin: false }));
  return {
    id: aut.credId, rawId: aut.credId,
    clientDataJSON: webauthn.bufferToBase64url(cd),
    authenticatorData: webauthn.bufferToBase64url(authData),
    publicKey: aut.spkiB64, publicKeyAlgorithm: -7,
    ...extra
  };
}

const dados = {};

before(async () => {
  await db.initDb();
  const acad = await db.createAcademyWithAdmin({
    academyName: 'Academia R2', ownerName: 'Dono R2', ownerEmail: 'dono-r2@teste.com', password: SENHA, plan: 'Pro'
  });
  dados.aluno = await db.insertMemberWithLogin(acad.id, {
    name: 'Aluno R2', email: 'aluno-r2@teste.com', password: SENHA, status: 'Ativo'
  });
  const login = await call('POST', '/api/login', { body: { email: 'aluno-r2@teste.com', password: SENHA } });
  dados.token = login.body.token;
  dados.userId = login.body.user?.id || dados.aluno.userId || dados.aluno.id;
});

after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

beforeEach(() => {
  resetRateLimits();
  biometricRoutes.setClock(() => Date.now());
  biometricRoutes.resetChallenges();
});

async function contarCredenciais() {
  const u = await db.getUserByEmail('aluno-r2@teste.com');
  return (await biometriaStore.listarAtivasPorUsuario(u.id)).length;
}

test('feliz: com a senha correta o cadastro completo segue e não devolve a senha', async () => {
  const opt = await call('POST', '/api/webauthn/register-options', { token: dados.token, body: { password: SENHA } });
  assert.equal(opt.status, 200);
  assert.ok(opt.body.challenge);
  assert.ok(!String(opt.raw).includes(SENHA));
  const aut = novoAutenticador();
  const ver = await call('POST', '/api/webauthn/register-verify', {
    token: dados.token, body: corpoVerify(aut, opt.body.challenge, { password: SENHA })
  });
  assert.equal(ver.status, 200, JSON.stringify(ver.body));
  assert.ok(!String(ver.raw).includes(SENHA));
  assert.equal(await contarCredenciais(), 1);
});

test('borda: token válido sem senha recebe 401 no register-options e no register-verify', async () => {
  const antes = await contarCredenciais();
  const opt = await call('POST', '/api/webauthn/register-options', { token: dados.token, body: {} });
  assert.equal(opt.status, 401);
  const optNulo = await call('POST', '/api/webauthn/register-options', { token: dados.token, body: { password: '' } });
  assert.equal(optNulo.status, 401);
  const ver = await call('POST', '/api/webauthn/register-verify', {
    token: dados.token, body: corpoVerify(novoAutenticador(), 'x')
  });
  assert.equal(ver.status, 401);
  assert.equal(await contarCredenciais(), antes);
});

test('erro: senha errada recebe 401 genérico e não registra, mesmo com desafio válido', async () => {
  const antes = await contarCredenciais();
  const opt = await call('POST', '/api/webauthn/register-options', { token: dados.token, body: { password: SENHA } });
  assert.equal(opt.status, 200);
  const ruim = await call('POST', '/api/webauthn/register-options', { token: dados.token, body: { password: 'errada-123456' } });
  assert.equal(ruim.status, 401);
  assert.ok(!String(ruim.raw).includes('errada-123456'));
  const ver = await call('POST', '/api/webauthn/register-verify', {
    token: dados.token, body: corpoVerify(novoAutenticador(), opt.body.challenge, { password: 'errada-123456' })
  });
  assert.equal(ver.status, 401);
  assert.equal(ver.body.error, ruim.body.error, 'mensagem idêntica nas duas rotas');
  assert.equal(await contarCredenciais(), antes);
});

test('erro: senha errada não consome o desafio pendente (cadastro legítimo ainda conclui)', async () => {
  const opt = await call('POST', '/api/webauthn/register-options', { token: dados.token, body: { password: SENHA } });
  await call('POST', '/api/webauthn/register-verify', {
    token: dados.token, body: corpoVerify(novoAutenticador(), opt.body.challenge, { password: 'errada-123456' })
  });
  const ver = await call('POST', '/api/webauthn/register-verify', {
    token: dados.token, body: corpoVerify(novoAutenticador(), opt.body.challenge, { password: SENHA })
  });
  assert.equal(ver.status, 200, JSON.stringify(ver.body));
});
