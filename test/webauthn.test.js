/*
  Testes TDD da Onda 11 (Parte 1): WebAuthn FIDO2 com criptografia real (ES256 e RS256).
  Cobre módulo puro, fluxos feliz/borda/erro, permissões (amr/role/IDOR), rate limit e
  comportamento em produção sem WEBAUTHN_RP_ID / WEBAUTHN_ORIGIN.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-webauthn-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-wa@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-wa-12345';
delete process.env.WEBAUTHN_RP_ID;
delete process.env.WEBAUTHN_ORIGIN;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { spawnSync } = require('node:child_process');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-wa-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const auth = require('../backend/auth');
const webauthn = require('../backend/webauthn');
const biometricRoutes = require('../backend/routes/biometric-routes');
const { server, resetRateLimits } = require('../backend/server');

const SENHA = 'senha-wa-12345';
const ORIGIN_LOCAL = 'http://localhost:3000';
const RP_ID_LOCAL = 'localhost';

let ipSeq = 1;
const novoIp = () => `10.50.0.${++ipSeq}`;

function call(method, url, { token, body, headers = {}, ip = novoIp() } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = Readable.from(payload ? [Buffer.from(payload)] : []);
    req.method = method;
    req.url = url;
    req.socket = { remoteAddress: ip };
    req.headers = { host: 'localhost:3000', 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/130.0', ...headers };
    if (token) req.headers.authorization = `Bearer ${token}`;
    const res = {
      req,
      headersSent: false,
      _headers: {},
      setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
      getHeader(k) { return this._headers[k.toLowerCase()]; },
      writeHead(status, h = {}) {
        this.status = status;
        for (const [k, v] of Object.entries(h)) this._headers[k.toLowerCase()] = v;
        this.headersSent = true;
      },
      end(data) {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch { /* texto/HTML */ }
        resolve({ status: this.status, headers: this._headers, body: parsed, raw: data });
      }
    };
    server.emit('request', req, res);
    setTimeout(() => reject(new Error(`timeout ${method} ${url}`)), 5000).unref();
  });
}

// ── AUTENTICADOR REAL (gera par de chaves, authenticatorData, clientDataJSON e assinatura) ──
function criarAutenticador(alg = -7) {
  const { publicKey, privateKey } = alg === -7
    ? crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
    : crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const credIdBuf = crypto.randomBytes(32);
  const credId = webauthn.bufferToBase64url(credIdBuf);
  return {
    alg,
    publicKey,
    privateKey,
    spkiB64: webauthn.bufferToBase64url(spkiDer),
    credIdBuf,
    credId
  };
}

function montarAuthData({ rpId = RP_ID_LOCAL, up = true, uv = true, at = false, signCount = 0, credIdBuf = null }) {
  const rpHash = crypto.createHash('sha256').update(rpId).digest();
  let flags = 0;
  if (up) flags |= 0x01;
  if (uv) flags |= 0x04;
  if (at) flags |= 0x40;
  const header = Buffer.alloc(37);
  rpHash.copy(header, 0);
  header[32] = flags;
  header.writeUInt32BE(signCount >>> 0, 33);
  if (!at) return header;

  const aaguid = Buffer.alloc(16, 0xaa);
  const cid = credIdBuf || crypto.randomBytes(32);
  const lenBuf = Buffer.alloc(2);
  lenBuf.writeUInt16BE(cid.length, 0);
  return Buffer.concat([header, aaguid, lenBuf, cid]);
}

function montarClientData({ type, challenge, origin = ORIGIN_LOCAL }) {
  return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), 'utf8');
}

function assinarWebAuthn(auth, authDataBuf, clientDataBuf) {
  const clientHash = crypto.createHash('sha256').update(clientDataBuf).digest();
  const signedData = Buffer.concat([authDataBuf, clientHash]);
  if (auth.alg === -257) {
    return crypto.sign('sha256', signedData, { key: auth.privateKey, padding: crypto.constants.RSA_PKCS1_PADDING });
  }
  return crypto.sign('sha256', signedData, auth.privateKey);
}

async function cadastrarDispositivo(token, autenticador, { origin = ORIGIN_LOCAL, rpId = RP_ID_LOCAL } = {}) {
  const optRes = await call('POST', '/api/webauthn/register-options', { token, body: { password: SENHA } });
  assert.equal(optRes.status, 200, `register-options falhou: ${JSON.stringify(optRes.body)}`);
  const clientDataBuf = montarClientData({ type: 'webauthn.create', challenge: optRes.body.challenge, origin });
  const authDataBuf = montarAuthData({ rpId, up: true, uv: true, at: true, signCount: 0, credIdBuf: autenticador.credIdBuf });
  const verRes = await call('POST', '/api/webauthn/register-verify', {
    token,
    body: {
      password: SENHA,
      id: autenticador.credId,
      rawId: autenticador.credId,
      clientDataJSON: webauthn.bufferToBase64url(clientDataBuf),
      authenticatorData: webauthn.bufferToBase64url(authDataBuf),
      publicKey: autenticador.spkiB64,
      publicKeyAlgorithm: autenticador.alg
    }
  });
  return { optRes, verRes, userHandle: optRes.body.user.id };
}

async function loginComDispositivo(email, autenticador, {
  ip = novoIp(),
  signCount = 1,
  origin = ORIGIN_LOCAL,
  rpId = RP_ID_LOCAL,
  up = true,
  uv = true,
  userHandle = null,
  overrideChallenge = null,
  adulterarAssinatura = false
} = {}) {
  const optRes = await call('POST', '/api/webauthn/login-options', { ip, body: { email } });
  assert.equal(optRes.status, 200, `login-options falhou: ${JSON.stringify(optRes.body)}`);
  const challenge = overrideChallenge || optRes.body.challenge;
  const clientDataBuf = montarClientData({ type: 'webauthn.get', challenge, origin });
  const authDataBuf = montarAuthData({ rpId, up, uv, at: false, signCount });
  const sigBuf = assinarWebAuthn(autenticador, authDataBuf, clientDataBuf);
  if (adulterarAssinatura) sigBuf[0] ^= 0xff;

  const verRes = await call('POST', '/api/webauthn/login-verify', {
    ip,
    body: {
      challengeId: optRes.body.challengeId,
      email,
      id: autenticador.credId,
      rawId: autenticador.credId,
      clientDataJSON: webauthn.bufferToBase64url(clientDataBuf),
      authenticatorData: webauthn.bufferToBase64url(authDataBuf),
      signature: webauthn.bufferToBase64url(sigBuf),
      userHandle
    }
  });
  return { optRes, verRes };
}

const dados = {};

before(async () => {
  await db.initDb();
  const acad = await db.createAcademyWithAdmin({
    academyName: 'Academia Biometria',
    ownerName: 'Dono Bio',
    ownerEmail: 'dono-wa@teste.com',
    password: SENHA,
    plan: 'Pro'
  });
  dados.acadId = acad.id;
  dados.alunoA = await db.insertMemberWithLogin(acad.id, {
    name: 'Aluno Alfa',
    email: 'aluno-a-wa@teste.com',
    password: SENHA,
    status: 'Ativo'
  });
  dados.alunoB = await db.insertMemberWithLogin(acad.id, {
    name: 'Aluno Beta',
    email: 'aluno-b-wa@teste.com',
    password: SENHA,
    status: 'Ativo'
  });
  await db.sbFetch('users', {
    method: 'POST',
    single: true,
    body: {
      id: 'func-wa-1',
      name: 'Func Bio',
      email: 'func-wa@teste.com',
      password_hash: db.hashPassword(SENHA),
      role: 'funcionario',
      academy_id: acad.id,
      created_at: new Date().toISOString()
    }
  });

  dados.tokenDono = (await call('POST', '/api/login', { body: { email: 'dono-wa@teste.com', password: SENHA } })).body.token;
  dados.tokenFunc = (await call('POST', '/api/login', { body: { email: 'func-wa@teste.com', password: SENHA } })).body.token;
  dados.tokenSuper = (await call('POST', '/api/login', { body: { email: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD } })).body.token;
  dados.tokenA = (await call('POST', '/api/login', { body: { email: 'aluno-a-wa@teste.com', password: SENHA } })).body.token;
  dados.tokenB = (await call('POST', '/api/login', { body: { email: 'aluno-b-wa@teste.com', password: SENHA } })).body.token;
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  resetRateLimits();
  biometricRoutes.setClock(() => Date.now());
  biometricRoutes.resetChallenges();
  delete process.env.WEBAUTHN_RP_ID;
  delete process.env.WEBAUTHN_ORIGIN;
  process.env.NODE_ENV = 'test';
});

// ── MÓDULO PURO ─────────────────────────────────────────────────────────────
test('módulo puro: parseAuthenticatorData rejeita buffers curtos ou truncados sem quebrar', () => {
  assert.throws(() => webauthn.parseAuthenticatorData(null), /Buffer/);
  assert.throws(() => webauthn.parseAuthenticatorData(Buffer.alloc(10)), /truncado/);
  assert.throws(() => webauthn.parseAuthenticatorData(Buffer.alloc(36)), /truncado/);

  // Flag AT=1 (0x40) mas sem cabeçalho de 55 bytes
  const curtoAt = Buffer.alloc(40);
  curtoAt[32] = 0x45;
  assert.throws(() => webauthn.parseAuthenticatorData(curtoAt), /truncado/);

  // Flag AT=1 com credIdLen=32 mas buffer termina antes
  const curtoCred = Buffer.alloc(60);
  curtoCred[32] = 0x45;
  curtoCred.writeUInt16BE(32, 53);
  assert.throws(() => webauthn.parseAuthenticatorData(curtoCred), /credentialId/);

  // Válido com AT=1
  const cid = crypto.randomBytes(16);
  const ok = montarAuthData({ up: true, uv: true, at: true, signCount: 42, credIdBuf: cid });
  const parsed = webauthn.parseAuthenticatorData(ok);
  assert.equal(parsed.flags.up, true);
  assert.equal(parsed.flags.uv, true);
  assert.equal(parsed.flags.at, true);
  assert.equal(parsed.signCount, 42);
  assert.deepEqual(parsed.credentialId, cid);
});

test('módulo puro: chavePublicaValida e verificarAssinatura validam ES256 e RS256 reais e recusam algoritmo trocado', () => {
  const ec = criarAutenticador(-7);
  const rsa = criarAutenticador(-257);

  assert.equal(webauthn.chavePublicaValida(ec.spkiB64, -7), true);
  assert.equal(webauthn.chavePublicaValida(rsa.spkiB64, -257), true);
  assert.equal(webauthn.chavePublicaValida(ec.spkiB64, -257), false);
  assert.equal(webauthn.chavePublicaValida(rsa.spkiB64, -7), false);
  assert.equal(webauthn.chavePublicaValida(ec.spkiB64, -8), false);
  assert.equal(webauthn.chavePublicaValida('lixo', -7), false);

  const authData = montarAuthData({ signCount: 7 });
  const clientData = montarClientData({ type: 'webauthn.get', challenge: 'abc123' });

  const sigEc = assinarWebAuthn(ec, authData, clientData);
  assert.equal(webauthn.verificarAssinatura({
    publicKeySpki: ec.spkiB64, alg: -7, authenticatorData: authData, clientDataJSON: clientData, signature: sigEc
  }), true);

  const sigRsa = assinarWebAuthn(rsa, authData, clientData);
  assert.equal(webauthn.verificarAssinatura({
    publicKeySpki: rsa.spkiB64, alg: -257, authenticatorData: authData, clientDataJSON: clientData, signature: sigRsa
  }), true);
});

// ── FELIZ (ES256 e RS256) ───────────────────────────────────────────────────
test('feliz: aluno entra com senha (amr=pwd), cadastra ES256, sai e entra com biometria (amr=webauthn + presença)', async () => {
  const loginSenha = await call('POST', '/api/login', { body: { email: 'aluno-a-wa@teste.com', password: SENHA } });
  assert.equal(loginSenha.status, 200);
  const payloadSenha = auth.verifyToken(loginSenha.body.token);
  assert.equal(payloadSenha.amr, 'pwd');

  const ec = criarAutenticador(-7);
  const { verRes: reg } = await cadastrarDispositivo(loginSenha.body.token, ec);
  assert.equal(reg.status, 200);
  assert.equal(reg.body.ok, true);

  const out = await call('POST', '/api/logout', { token: loginSenha.body.token });
  assert.equal(out.status, 200);

  const { optRes, verRes } = await loginComDispositivo('aluno-a-wa@teste.com', ec, { signCount: 1 });
  assert.ok(optRes.body.allowCredentials.some(c => c.id === ec.credId));
  assert.equal(verRes.status, 200);
  assert.equal(verRes.body.role, 'aluno');
  assert.ok(verRes.body.token);
  assert.equal(verRes.body.presenca?.registrada, true);

  const payloadBio = auth.verifyToken(verRes.body.token);
  assert.equal(payloadBio.amr, 'webauthn');
  assert.equal(payloadBio.userId, payloadSenha.userId);
});

test('feliz: fluxo completo funciona também com RS256 (-257) real', async () => {
  const rsa = criarAutenticador(-257);
  const { verRes: reg } = await cadastrarDispositivo(dados.tokenA, rsa);
  assert.equal(reg.status, 200);

  const { verRes } = await loginComDispositivo('aluno-a-wa@teste.com', rsa, { signCount: 1 });
  assert.equal(verRes.status, 200);
  assert.equal(auth.verifyToken(verRes.body.token).amr, 'webauthn');
});

// ── BORDA ───────────────────────────────────────────────────────────────────
test('borda: e-mail com maiúsculas/espaços, signCount=0 aceito, 2 aparelhos e remoção revoga acesso', async () => {
  const ec1 = criarAutenticador(-7);
  const ec2 = criarAutenticador(-7);
  assert.equal((await cadastrarDispositivo(dados.tokenB, ec1)).verRes.status, 200);
  assert.equal((await cadastrarDispositivo(dados.tokenB, ec2)).verRes.status, 200);

  // E-mail com maiúsculas e espaços + signCount sempre 0
  const l1 = await loginComDispositivo('  ALUNO-B-WA@Teste.COM  ', ec1, { signCount: 0 });
  assert.equal(l1.verRes.status, 200);
  const l1b = await loginComDispositivo('aluno-b-wa@teste.com', ec1, { signCount: 0 });
  assert.equal(l1b.verRes.status, 200);

  // 2º aparelho também entra
  const l2 = await loginComDispositivo('aluno-b-wa@teste.com', ec2, { signCount: 5 });
  assert.equal(l2.verRes.status, 200);

  // Lista não expõe chave pública
  const listRes = await call('GET', '/api/webauthn/credenciais', { token: dados.tokenB });
  assert.equal(listRes.status, 200);
  assert.ok(listRes.body.length >= 2);
  for (const item of listRes.body) {
    assert.equal(item.publicKey, undefined);
    assert.equal(item.public_key, undefined);
    assert.ok(item.id && item.identificador && item.created_at);
  }

  // Remove o primeiro aparelho e garante que ele não entra mais, mas o segundo continua
  const alvo = listRes.body[listRes.body.length - 1];
  const delRes = await call('DELETE', `/api/webauthn/credenciais/${encodeURIComponent(alvo.id)}`, { token: dados.tokenB });
  assert.equal(delRes.status, 200);

  // Identifica qual autenticador foi removido (estavam ordenados desc por created_at -> último é ec1)
  const aposRemocaoEc1 = await loginComDispositivo('aluno-b-wa@teste.com', ec1, { signCount: 0 });
  assert.equal(aposRemocaoEc1.verRes.status, 401);
  assert.equal(aposRemocaoEc1.verRes.body.token, undefined);

  const aposRemocaoEc2 = await loginComDispositivo('aluno-b-wa@teste.com', ec2, { signCount: 6 });
  assert.equal(aposRemocaoEc2.verRes.status, 200);

  // E-mail inexistente devolve a mesma forma, com o teto de ids sintéticos (ver webauthn-oraculo.test.js)
  const inex = await call('POST', '/api/webauthn/login-options', { body: { email: 'nao-existe@teste.com' } });
  assert.equal(inex.status, 200);
  assert.ok(inex.body.challengeId && inex.body.challenge && inex.body.rpId);
  assert.equal(inex.body.allowCredentials.length, 5);
  assert.equal(inex.body.allowCredentials[0].type, 'public-key');
});

// ── ERROS DE SEGURANÇA (401 sem token + 404 rotas antigas) ──────────────────
test('erro: todas as tentativas inválidas ou adulteradas devolvem 401 sem token e rotas antigas devolvem 404', async () => {
  const ecA = criarAutenticador(-7);
  const { userHandle } = await cadastrarDispositivo(dados.tokenA, ecA);

  // Primeiro login válido com signCount=5 para testar replay de contador depois
  const okInit = await loginComDispositivo('aluno-a-wa@teste.com', ecA, { signCount: 5, userHandle });
  assert.equal(okInit.verRes.status, 200);

  // 1. Credencial do aluno A usada com e-mail do aluno B
  const outroEmail = await loginComDispositivo('aluno-b-wa@teste.com', ecA, { signCount: 6 });
  assert.equal(outroEmail.verRes.status, 401);
  assert.equal(outroEmail.verRes.body.token, undefined);

  // 2. Assinatura adulterada (1 byte trocado)
  const sigAdulterada = await loginComDispositivo('aluno-a-wa@teste.com', ecA, { signCount: 6, adulterarAssinatura: true });
  assert.equal(sigAdulterada.verRes.status, 401);
  assert.equal(sigAdulterada.verRes.body.token, undefined);

  // 3. clientDataJSON com outro desafio
  const outroDesafio = await loginComDispositivo('aluno-a-wa@teste.com', ecA, { signCount: 6, overrideChallenge: 'desafio-falso' });
  assert.equal(outroDesafio.verRes.status, 401);
  assert.equal(outroDesafio.verRes.body.token, undefined);

  // 4. Desafio reutilizado (2º uso)
  const opt = await call('POST', '/api/webauthn/login-options', { body: { email: 'aluno-a-wa@teste.com' } });
  const cBuf = montarClientData({ type: 'webauthn.get', challenge: opt.body.challenge });
  const aBuf = montarAuthData({ signCount: 7 });
  const sBuf = assinarWebAuthn(ecA, aBuf, cBuf);
  const bodyReplay = {
    challengeId: opt.body.challengeId,
    email: 'aluno-a-wa@teste.com',
    id: ecA.credId,
    rawId: ecA.credId,
    clientDataJSON: webauthn.bufferToBase64url(cBuf),
    authenticatorData: webauthn.bufferToBase64url(aBuf),
    signature: webauthn.bufferToBase64url(sBuf)
  };
  const primeiroUso = await call('POST', '/api/webauthn/login-verify', { body: bodyReplay });
  assert.equal(primeiroUso.status, 200);
  const segundoUso = await call('POST', '/api/webauthn/login-verify', { body: bodyReplay });
  assert.equal(segundoUso.status, 401);
  assert.equal(segundoUso.body.token, undefined);

  // 5. Desafio expirado (relógio injetado)
  let relogio = 1_700_000_000_000;
  biometricRoutes.setClock(() => relogio);
  const optExp = await call('POST', '/api/webauthn/login-options', { body: { email: 'aluno-a-wa@teste.com' } });
  relogio += 3 * 60 * 1000; // > 2 min
  const cExp = montarClientData({ type: 'webauthn.get', challenge: optExp.body.challenge });
  const aExp = montarAuthData({ signCount: 8 });
  const sExp = assinarWebAuthn(ecA, aExp, cExp);
  const expirado = await call('POST', '/api/webauthn/login-verify', {
    body: {
      challengeId: optExp.body.challengeId,
      email: 'aluno-a-wa@teste.com',
      id: ecA.credId,
      rawId: ecA.credId,
      clientDataJSON: webauthn.bufferToBase64url(cExp),
      authenticatorData: webauthn.bufferToBase64url(aExp),
      signature: webauthn.bufferToBase64url(sExp)
    }
  });
  assert.equal(expirado.status, 401);
  assert.equal(expirado.body.token, undefined);
  biometricRoutes.setClock(() => Date.now());

  // 6. Origem errada
  const origemErrada = await loginComDispositivo('aluno-a-wa@teste.com', ecA, { signCount: 8, origin: 'https://evil.example' });
  assert.equal(origemErrada.verRes.status, 401);
  assert.equal(origemErrada.verRes.body.token, undefined);

  // 7. rpIdHash de outro domínio
  const rpErrado = await loginComDispositivo('aluno-a-wa@teste.com', ecA, { signCount: 8, rpId: 'evil.example' });
  assert.equal(rpErrado.verRes.status, 401);
  assert.equal(rpErrado.verRes.body.token, undefined);

  // 8. Flag UV desligada
  const semUv = await loginComDispositivo('aluno-a-wa@teste.com', ecA, { signCount: 8, uv: false });
  assert.equal(semUv.verRes.status, 401);
  assert.equal(semUv.verRes.body.token, undefined);

  // 9. Contador menor que o guardado (guardado=7, enviado=3)
  const contMenor = await loginComDispositivo('aluno-a-wa@teste.com', ecA, { signCount: 3 });
  assert.equal(contMenor.verRes.status, 401);
  assert.equal(contMenor.verRes.body.token, undefined);

  // 10. Credencial antiga sem public_key
  const legadoId = webauthn.bufferToBase64url(crypto.randomBytes(16));
  const usersA = await db.getUsersByEmail('aluno-a-wa@teste.com');
  await db.sbFetch('biometrias', {
    method: 'POST',
    single: true,
    body: {
      credential_id: legadoId,
      user_id: String(usersA[0].id),
      academy_id: String(dados.acadId),
      label: 'Legado',
      created_at: new Date().toISOString()
    }
  });
  const optLegado = await call('POST', '/api/webauthn/login-options', { body: { email: 'aluno-a-wa@teste.com' } });
  assert.equal(optLegado.body.allowCredentials.some(c => c.id === legadoId), false);
  const cLeg = montarClientData({ type: 'webauthn.get', challenge: optLegado.body.challenge });
  const aLeg = montarAuthData({ signCount: 9 });
  const verLeg = await call('POST', '/api/webauthn/login-verify', {
    body: {
      challengeId: optLegado.body.challengeId,
      email: 'aluno-a-wa@teste.com',
      id: legadoId,
      rawId: legadoId,
      clientDataJSON: webauthn.bufferToBase64url(cLeg),
      authenticatorData: webauthn.bufferToBase64url(aLeg),
      signature: webauthn.bufferToBase64url(crypto.randomBytes(64))
    }
  });
  assert.equal(verLeg.status, 401);
  assert.equal(verLeg.body.token, undefined);

  // 11. Rotas antigas removidas -> 404
  assert.equal((await call('GET', '/api/biometric/challenge')).status, 404);
  assert.equal((await call('POST', '/api/biometric/register', { token: dados.tokenA, body: { credentialId: 'x' } })).status, 404);
  assert.equal((await call('POST', '/api/biometric/login', { body: { credentialId: ecA.credId } })).status, 404);
});

// ── PERMISSÕES & RATE LIMIT ─────────────────────────────────────────────────
test('permissão: amr=webauthn, dono, func e superadmin recebem 403 ao cadastrar; credencial de outro aluno retorna 404', async () => {
  const ec = criarAutenticador(-7);
  await cadastrarDispositivo(dados.tokenA, ec);
  const bioLogin = await loginComDispositivo('aluno-a-wa@teste.com', ec, { signCount: 1 });
  assert.equal(bioLogin.verRes.status, 200);
  const tokenBio = bioLogin.verRes.body.token;

  // Sessão amr: 'webauthn' não pode cadastrar nova biometria
  const regViaBio = await call('POST', '/api/webauthn/register-options', { token: tokenBio, body: {} });
  assert.equal(regViaBio.status, 403);
  const verViaBio = await call('POST', '/api/webauthn/register-verify', { token: tokenBio, body: {} });
  assert.equal(verViaBio.status, 403);

  // Dono, funcionário e superadmin não cadastram biometria
  for (const tk of [dados.tokenDono, dados.tokenFunc, dados.tokenSuper]) {
    assert.equal((await call('POST', '/api/webauthn/register-options', { token: tk, body: {} })).status, 403);
    assert.equal((await call('POST', '/api/webauthn/register-verify', { token: tk, body: {} })).status, 403);
  }

  // Aluno B não vê nem remove credencial do Aluno A
  const listaA = (await call('GET', '/api/webauthn/credenciais', { token: dados.tokenA })).body;
  const listaB = (await call('GET', '/api/webauthn/credenciais', { token: dados.tokenB })).body;
  assert.equal(listaB.some(c => listaA.some(a => a.id === c.id)), false);

  const delAlheia = await call('DELETE', `/api/webauthn/credenciais/${encodeURIComponent(listaA[0].id)}`, { token: dados.tokenB });
  assert.equal(delAlheia.status, 404);
});

test('rate limit: 6ª falha seguida no login biométrico retorna 429 com Retry-After', async () => {
  const ec = criarAutenticador(-7);
  await cadastrarDispositivo(dados.tokenA, ec);
  const ipAtacante = '198.51.100.77';

  for (let i = 0; i < 5; i++) {
    const r = await loginComDispositivo('aluno-a-wa@teste.com', ec, { ip: ipAtacante, adulterarAssinatura: true });
    assert.equal(r.verRes.status, 401);
  }

  const opt6 = await call('POST', '/api/webauthn/login-options', { ip: ipAtacante, body: { email: 'aluno-a-wa@teste.com' } });
  assert.equal(opt6.status, 429);
  assert.ok(Number(opt6.headers['retry-after']) >= 1);

  const ver6 = await call('POST', '/api/webauthn/login-verify', { ip: ipAtacante, body: { email: 'aluno-a-wa@teste.com' } });
  assert.equal(ver6.status, 429);
  assert.ok(Number(ver6.headers['retry-after']) >= 1);
});

// ── PRODUÇÃO SEM CONFIGURAÇÃO ───────────────────────────────────────────────
test('produção sem WEBAUTHN_RP_ID/WEBAUTHN_ORIGIN: servidor sobe e rotas de biometria respondem 503', async () => {
  process.env.NODE_ENV = 'production';
  delete process.env.WEBAUTHN_RP_ID;
  delete process.env.WEBAUTHN_ORIGIN;

  const r1 = await call('POST', '/api/webauthn/login-options', { body: { email: 'aluno-a-wa@teste.com' } });
  assert.equal(r1.status, 503);
  const r2 = await call('POST', '/api/webauthn/register-options', { token: dados.tokenA, body: { password: SENHA } });
  assert.equal(r2.status, 503);
  const r3 = await call('GET', '/api/webauthn/credenciais', { token: dados.tokenA });
  assert.equal(r3.status, 503);

  // Confirma boot real em NODE_ENV=production sem variáveis WebAuthn
  const probe = spawnSync(
    process.execPath,
    [
      '-e',
      "const s = require('./backend/server'); s.start(0).then(srv => { const go = async () => { const addr = srv.address(); const r = await fetch('http://127.0.0.1:' + addr.port + '/api/webauthn/login-options', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.com' }) }); const rPage = await fetch('http://127.0.0.1:' + addr.port + '/login.html'); console.log('STATUS=' + r.status + ',LOGIN=' + rPage.status); srv.close(); }; if (srv.listening) go(); else srv.once('listening', go); });"
    ],
    {
      cwd: path.join(__dirname, '..'),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        FITGESTY_LOCAL_DB: '1',
        FITGESTY_LOCAL_DB_PATH: path.join(tmpDir, 'prod-boot.json'),
        JWT_SECRET: 'segredo-producao-teste-com-32-caracteres-min',
        SUPER_ADMIN_EMAIL: 'mestre@teste.com',
        SUPER_ADMIN_PASSWORD: 'mestre-password-123'
      },
      encoding: 'utf8',
      timeout: 5000
    }
  );
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /STATUS=503,LOGIN=200/);
});

test('borda e rate limit de cadastro: 6ª credencial dá 409, 11ª chamada register-* dá 429 e produção aceita lista de WEBAUTHN_ORIGIN', async () => {
  await db.insertMemberWithLogin(dados.acadId, {
    name: 'Aluno Prod',
    email: 'aluno-prod-wa@teste.com',
    password: SENHA,
    status: 'Ativo'
  });
  const tokProd = (await call('POST', '/api/login', { body: { email: 'aluno-prod-wa@teste.com', password: SENHA } })).body.token;

  // Lista de origens separadas por vírgula em produção
  process.env.NODE_ENV = 'production';
  process.env.WEBAUTHN_RP_ID = 'fitgesty.onrender.com';
  process.env.WEBAUTHN_ORIGIN = 'https://fitgesty.onrender.com, https://app.fitgesty.com';
  const ecProd = criarAutenticador(-7);
  const cadProd = await cadastrarDispositivo(tokProd, ecProd, {
    origin: 'https://app.fitgesty.com',
    rpId: 'fitgesty.onrender.com'
  });
  assert.equal(cadProd.verRes.status, 200);
  const loginProd = await loginComDispositivo('aluno-prod-wa@teste.com', ecProd, {
    origin: 'https://app.fitgesty.com',
    rpId: 'fitgesty.onrender.com',
    signCount: 1,
    userHandle: 'handle-errado'
  });
  // userHandle divergente -> 401 sem token
  assert.equal(loginProd.verRes.status, 401);
  assert.equal(loginProd.verRes.body.token, undefined);

  const loginProdOk = await loginComDispositivo('aluno-prod-wa@teste.com', ecProd, {
    origin: 'https://app.fitgesty.com',
    rpId: 'fitgesty.onrender.com',
    signCount: 2,
    userHandle: cadProd.userHandle
  });
  assert.equal(loginProdOk.verRes.status, 200);

  // Volta para modo test
  process.env.NODE_ENV = 'test';
  delete process.env.WEBAUTHN_RP_ID;
  delete process.env.WEBAUTHN_ORIGIN;

  // Aluno novo para testar limite exato de 5 credenciais (6ª -> 409) e rate limit de 10 reqs
  await db.insertMemberWithLogin(dados.acadId, {
    name: 'Aluno Limite',
    email: 'aluno-lim-wa@teste.com',
    password: SENHA,
    status: 'Ativo'
  });
  const tokLim = (await call('POST', '/api/login', { body: { email: 'aluno-lim-wa@teste.com', password: SENHA } })).body.token;
  for (let i = 0; i < 5; i++) {
    const dev = criarAutenticador(-7);
    const r = await cadastrarDispositivo(tokLim, dev);
    assert.equal(r.verRes.status, 200);
  }
  // 5 cadastros = 10 chamadas (5 register-options + 5 register-verify) -> 11ª dá 429
  const opt11 = await call('POST', '/api/webauthn/register-options', { token: tokLim, body: { password: SENHA } });
  assert.equal(opt11.status, 429);
  assert.ok(Number(opt11.headers['retry-after']) >= 1);

  // Após reset do rate limit, 6ª tentativa de cadastro dá 409
  resetRateLimits();
  const opt6 = await call('POST', '/api/webauthn/register-options', { token: tokLim, body: { password: SENHA } });
  assert.equal(opt6.status, 409);
});

// ── AUTOCOMPLETE NO LOGIN ───────────────────────────────────────────────────
test('frontend: login.html tem autocomplete=username/current-password e scripts de biometria respeitam as regras', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'login.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'login-page.js'), 'utf8');
  const bioJs = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'aluno-biometria.js'), 'utf8');
  assert.match(html, /id="emailInput"[^>]*autocomplete="username"/);
  assert.match(html, /id="passwordInput"[^>]*autocomplete="current-password"/);
  assert.match(js, /localStorage\.removeItem\(['"]fit_biometric_cred_id['"]\)/);
  assert.doesNotMatch(js, /localStorage\.getItem\(['"]fit_biometric_cred_id/);
  assert.doesNotMatch(js, /\/api\/biometric\//);
  assert.match(js, /\/api\/webauthn\/login-options/);
  assert.match(js, /\/api\/webauthn\/login-verify/);

  assert.match(bioJs, /getPublicKey/);
  assert.match(bioJs, /getAuthenticatorData/);
  assert.match(bioJs, /getPublicKeyAlgorithm/);
  assert.match(bioJs, /fg-btn-danger/);
  assert.doesNotMatch(bioJs, /localStorage\.setItem/);
  assert.doesNotMatch(bioJs, /\b(alert|confirm|prompt)\s*\(/);
});
