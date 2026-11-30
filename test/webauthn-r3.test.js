/*
  R3: (W1) login-options devolve SEMPRE a mesma quantidade de entradas em allowCredentials (o teto de
  credenciais por aluno), completando com ids sintéticos determinísticos e embaralhando por e-mail;
  (W2) o cadastro biométrico confere a senha com scrypt assíncrono, mantendo 401 e mensagem.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-webauthn-r3-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-r3@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-r3-12345';
delete process.env.WEBAUTHN_RP_ID;
delete process.env.WEBAUTHN_ORIGIN;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-wa-r3-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const webauthn = require('../backend/webauthn');
const biometricRoutes = require('../backend/routes/biometric-routes');
const biometriaStore = require('../backend/biometria-store');
const { server, resetRateLimits } = require('../backend/server');

const SENHA = 'senha-r3-12345';
const ORIGIN = 'http://localhost:3000';
const TETO = biometriaStore.MAX_CREDENCIAIS_POR_USUARIO;
let ipSeq = 1;
const novoIp = () => `10.70.0.${++ipSeq}`;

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

function novoAutenticador(tamanho = 32) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const credIdBuf = crypto.randomBytes(tamanho);
  return {
    privateKey, credIdBuf,
    credId: webauthn.bufferToBase64url(credIdBuf),
    spkiB64: webauthn.bufferToBase64url(publicKey.export({ format: 'der', type: 'spki' }))
  };
}

const dados = { contas: {} };

async function registrarDireto(email, aut) {
  const u = await db.getUserByEmail(email);
  await biometriaStore.registrarCredencial({
    credentialId: aut.credId, userId: u.id, academyId: dados.acadId, label: 'R3', publicKey: aut.spkiB64, alg: -7,
    signCount: 0, userHandle: crypto.randomBytes(32).toString('base64url')
  });
}

async function conta(email) {
  await db.insertMemberWithLogin(dados.acadId, { name: email, email, password: SENHA, status: 'Ativo' });
}

const opcoes = (email) => call('POST', '/api/webauthn/login-options', { body: { email } });

before(async () => {
  await db.initDb();
  const acad = await db.createAcademyWithAdmin({
    academyName: 'Academia R3', ownerName: 'Dono R3', ownerEmail: 'dono-r3@teste.com', password: SENHA, plan: 'Pro'
  });
  dados.acadId = acad.id;
});

after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

beforeEach(() => {
  resetRateLimits();
  biometricRoutes.setClock(() => Date.now());
  biometricRoutes.resetChallenges();
});

// W1 feliz
test('W1 feliz: inexistente, sem biometria e com 1, 2 e 5 passkeys devolvem a mesma quantidade de entradas (o teto)', async () => {
  for (const [n, email] of [[0, 'sem-r3@teste.com'], [1, 'um-r3@teste.com'], [2, 'dois-r3@teste.com'], [5, 'cinco-r3@teste.com']]) {
    await conta(email);
    for (let i = 0; i < n; i++) await registrarDireto(email, novoAutenticador());
  }
  const casos = ['inexistente-r3@teste.com', 'sem-r3@teste.com', 'um-r3@teste.com', 'dois-r3@teste.com', 'cinco-r3@teste.com'];
  for (const email of casos) {
    const r = await opcoes(email);
    assert.equal(r.status, 200);
    assert.equal(r.body.allowCredentials.length, TETO, email);
    assert.equal(new Set(r.body.allowCredentials.map(c => c.id)).size, TETO, `ids distintos em ${email}`);
  }
});

test('W1 feliz: login real com credencial no meio da lista continua funcionando', async () => {
  const email = 'meio-r3@teste.com';
  await conta(email);
  const auts = [novoAutenticador(), novoAutenticador(), novoAutenticador(), novoAutenticador(), novoAutenticador()];
  for (const a of auts) await registrarDireto(email, a);
  const alvo = auts[2];
  const opt = await opcoes(email);
  const ids = opt.body.allowCredentials.map(c => c.id);
  assert.equal(ids.length, TETO);
  assert.ok(ids.includes(alvo.credId));
  const rpHash = crypto.createHash('sha256').update('localhost').digest();
  const authData = Buffer.alloc(37);
  rpHash.copy(authData, 0);
  authData[32] = 0x01 | 0x04;
  authData.writeUInt32BE(1, 33);
  const cd = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: opt.body.challenge, origin: ORIGIN, crossOrigin: false }));
  const sig = crypto.sign('sha256', Buffer.concat([authData, crypto.createHash('sha256').update(cd).digest()]), alvo.privateKey);
  const ver = await call('POST', '/api/webauthn/login-verify', {
    body: {
      challengeId: opt.body.challengeId, email, id: alvo.credId, rawId: alvo.credId,
      clientDataJSON: webauthn.bufferToBase64url(cd), authenticatorData: webauthn.bufferToBase64url(authData),
      signature: webauthn.bufferToBase64url(sig), userHandle: null
    }
  });
  assert.equal(ver.status, 200, JSON.stringify(ver.body));
  assert.ok(ver.body.token);
});

// W1 borda
test('W1 borda: decoys são estáveis para o mesmo e-mail, a ordem é a mesma e a posição não é fixa', async () => {
  const a = await opcoes('cinco-r3@teste.com');
  const b = await opcoes('  CINCO-R3@Teste.com ');
  assert.deepEqual(a.body.allowCredentials, b.body.allowCredentials);
  const x = await opcoes('inexistente-r3@teste.com');
  const y = await opcoes('inexistente-r3@teste.com');
  assert.deepEqual(x.body.allowCredentials, y.body.allowCredentials);
  // Com 1 real, a posição dela varia conforme o e-mail (não fica sempre no índice 0).
  const u = await db.getUserByEmail('um-r3@teste.com');
  const real = (await biometriaStore.listarAtivasPorUsuario(u.id))[0].credentialId;
  const posicoes = new Set();
  for (let i = 0; i < 12; i++) {
    const email = `pos-${i}-r3@teste.com`;
    await conta(email);
    const aut = novoAutenticador();
    await registrarDireto(email, aut);
    posicoes.add((await opcoes(email)).body.allowCredentials.findIndex(c => c.id === aut.credId));
  }
  assert.ok(real);
  assert.ok(posicoes.size > 1, `posições observadas: ${[...posicoes]}`);
});

test('W1 borda: tamanho do decoy segue o das credenciais reais do usuário; padrão de 32 bytes sem credencial', async () => {
  const email = 'tam-r3@teste.com';
  await conta(email);
  await registrarDireto(email, novoAutenticador(20));
  const comReal = await opcoes(email);
  assert.deepEqual([...new Set(comReal.body.allowCredentials.map(c => webauthn.base64urlToBuffer(c.id).length))], [20]);
  const sem = await opcoes('inexistente-r3@teste.com');
  assert.deepEqual([...new Set(sem.body.allowCredentials.map(c => webauthn.base64urlToBuffer(c.id).length))], [32]);
});

// W1 erro
test('W1 erro: decoys nunca casam com credencial cadastrada e e-mail inválido continua 400', async () => {
  const r = await opcoes('inexistente-r3@teste.com');
  for (const c of r.body.allowCredentials) assert.equal(await biometriaStore.buscarPorCredentialId(c.id), null);
  assert.equal((await opcoes('sem-arroba')).status, 400);
});

// W2
test('W2: cadastro com senha certa passa; senha errada continua 401 com a mesma mensagem', async () => {
  await conta('w2-r3@teste.com');
  const login = await call('POST', '/api/login', { body: { email: 'w2-r3@teste.com', password: SENHA } });
  const token = login.body.token;
  const ok = await call('POST', '/api/webauthn/register-options', { token, body: { password: SENHA } });
  assert.equal(ok.status, 200);
  const ruim = await call('POST', '/api/webauthn/register-options', { token, body: { password: 'errada-123456' } });
  assert.equal(ruim.status, 401);
  assert.ok(ruim.body.error);
  const semSenha = await call('POST', '/api/webauthn/register-options', { token, body: {} });
  assert.equal(semSenha.status, 401);
  assert.equal(semSenha.body.error, ruim.body.error);
});

test('W2: a conferência de senha usa a versão assíncrona do scrypt', () => {
  const src = fs.readFileSync(path.join(__dirname, '../backend/routes/biometric-routes.js'), 'utf8');
  assert.match(src, /verifyPasswordAsync/);
  assert.doesNotMatch(src, /[^A-Za-z]verifyPassword\(/);
});
