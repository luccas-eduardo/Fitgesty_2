/*
  =============================================================================
  FitGesty — Rotas de biometria (WebAuthn FIDO2 com verificação criptográfica)
  - Cadastro exclusivo de aluno com sessão aberta por senha (amr: 'pwd').
  - Login amarrado ao e-mail informado e verificado via assinatura real.
  - Desafios de uso único em memória com TTL e teto de tamanho.
  =============================================================================
*/

const crypto = require('node:crypto');
const db = require('../db');
const auth = require('../auth');
const limits = require('../rate-limits');
const security = require('../security');
const webauthn = require('../webauthn');
const biometriaStore = require('../biometria-store');
const { verifyPassword } = require('../db-core');
const { STATUS, send, parseBody, getSession, getRedirectForRole, safeEqual, checkAcademyActive } = require('../http-utils');

const MAX_CHALLENGES = 10000;
const REGISTER_TTL_MS = 5 * 60 * 1000;
const LOGIN_TTL_MS = 2 * 60 * 1000;
const MSG_FALHA_BIOMETRIA = 'Não foi possível confirmar a biometria.';
const MSG_SENHA_CADASTRO = 'Confirme sua senha para cadastrar a biometria.';

const registerChallenges = new Map();
const loginChallenges = new Map();
let nowFn = () => Date.now();

function setClock(fn) {
  nowFn = typeof fn === 'function' ? fn : () => Date.now();
}

function resetChallenges() {
  registerChallenges.clear();
  loginChallenges.clear();
}

function purgeExpired(map, now = nowFn()) {
  for (const [k, v] of map) {
    if (v.exp <= now) map.delete(k);
  }
}

setInterval(() => {
  const agora = nowFn();
  purgeExpired(registerChallenges, agora);
  purgeExpired(loginChallenges, agora);
}, 60 * 1000).unref();

function setBounded(map, key, value) {
  const agora = nowFn();
  purgeExpired(map, agora);
  if (map.size >= MAX_CHALLENGES && !map.has(key)) {
    map.delete(map.keys().next().value);
  }
  map.set(key, value);
}

function tooManyRequests(res, req, retryAfterSec) {
  return send(
    res,
    STATUS.TOO_MANY_REQUESTS,
    { error: 'Muitas tentativas em sequência. Aguarde alguns minutos e tente novamente.', retryAfterSec },
    { 'Retry-After': String(retryAfterSec) },
    req
  );
}

function resumirAparelho(userAgent) {
  const ua = String(userAgent || '');
  if (!ua) return 'Aparelho';
  let sistema = 'Navegador';
  if (/iPhone/i.test(ua)) sistema = 'iPhone';
  else if (/iPad/i.test(ua)) sistema = 'iPad';
  else if (/Android/i.test(ua)) sistema = 'Android';
  else if (/Macintosh|Mac OS X/i.test(ua)) sistema = 'Mac';
  else if (/Windows/i.test(ua)) sistema = 'Windows';
  else if (/Linux/i.test(ua)) sistema = 'Linux';

  let navegador = '';
  if (/Edg\//i.test(ua)) navegador = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) navegador = 'Chrome';
  else if (/Firefox\//i.test(ua)) navegador = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) navegador = 'Safari';

  const texto = navegador ? `${sistema} • ${navegador}` : sistema;
  return texto.slice(0, 80);
}

function abreviarId(credentialId) {
  const s = String(credentialId || '');
  if (s.length <= 12) return s;
  return `${s.slice(0, 6)}…${s.slice(-4)}`;
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

// Identificador sintético (32 bytes em base64url, o tamanho de uma credencial real) derivado do e-mail
// com um segredo do servidor. É determinístico por e-mail e não corresponde a nenhuma credencial real.
function credencialSinteticaPara(cleanEmail) {
  const chave = crypto.createHmac('sha256', String(auth.JWT_SECRET)).update('fitgesty:webauthn:allow-decoy:v1').digest();
  return crypto.createHmac('sha256', chave).update(cleanEmail).digest().toString('base64url');
}

function extractCredId(id, rawId) {
  if (rawId) {
    const rawBuf = webauthn.base64urlToBuffer(String(rawId));
    const canon = webauthn.bufferToBase64url(rawBuf);
    if (id && String(id) !== canon) {
      throw new Error('id divergente de rawId');
    }
    return { credId: canon, rawBuf };
  }
  if (id) {
    const rawBuf = webauthn.base64urlToBuffer(String(id));
    return { credId: webauthn.bufferToBase64url(rawBuf), rawBuf };
  }
  throw new Error('credentialId ausente');
}

function checkConfigOr503(res, req) {
  const config = webauthn.resolveWebAuthnConfig(process.env);
  if (!config.configured) {
    send(res, 503, { error: 'Biometria não configurada.' }, {}, req);
    return null;
  }
  return config;
}

// Recusa (403) quando a academia do aluno está suspensa. Retorna true se já respondeu.
async function recusaAcademiaSuspensa(req, res, session) {
  const academia = await checkAcademyActive(session);
  if (academia.ok) return false;
  send(res, academia.status, { error: academia.error }, {}, req);
  return true;
}

function requireAlunoSession(req, res, { requirePwd = false } = {}) {
  const session = getSession(req);
  if (!session) {
    send(res, STATUS.UNAUTHORIZED, { error: 'Acesso não autorizado. Faça login para continuar.' }, {}, req);
    return null;
  }
  if (session.isDemo || session.role !== 'aluno') {
    send(res, STATUS.FORBIDDEN, { error: 'Disponível apenas para alunos com conta real.' }, {}, req);
    return null;
  }
  if (requirePwd && session.amr !== 'pwd') {
    send(res, STATUS.FORBIDDEN, { error: 'Por segurança, entre com e-mail e senha para cadastrar a biometria.' }, {}, req);
    return null;
  }
  return session;
}

// Prova de posse da senha para cadastrar credencial: a senha vem no corpo e é conferida contra o hash do banco.
// Responde 401 genérico (sem distinguir ausente de errada). Devolve o usuário aluno ou null (já respondeu).
async function exigirSenhaAtual(req, res, session, body) {
  const senha = body && typeof body.password === 'string' ? body.password : '';
  const user = senha ? await db.getUserById(session.userId) : null;
  const ok = !!user && user.role === 'aluno' && !!(await verifyPassword(senha, user.passwordHash || user.password_hash));
  if (!ok) {
    send(res, STATUS.UNAUTHORIZED, { error: MSG_SENHA_CADASTRO }, {}, req);
    return null;
  }
  return user;
}

async function handleRegisterOptions(req, res) {
  const config = checkConfigOr503(res, req);
  if (!config) return true;

  const session = requireAlunoSession(req, res, { requirePwd: true });
  if (!session) return true;
  if (await recusaAcademiaSuspensa(req, res, session)) return true;

  const limite = limits.webauthnRegisterLimiter.consume(String(session.userId));
  if (limite.blocked) return tooManyRequests(res, req, limite.retryAfterSec);

  const bodyOpt = await parseBody(req);
  const user = await exigirSenhaAtual(req, res, session, bodyOpt);
  if (!user) return true;

  const existentes = await biometriaStore.listarAtivasPorUsuario(user.id);
  if (existentes.length >= biometriaStore.MAX_CREDENCIAIS_POR_USUARIO) {
    return send(res, STATUS.CONFLICT, {
      error: 'Limite de 5 aparelhos atingido. Remova um aparelho antes de cadastrar outro.'
    }, {}, req);
  }

  const userHandle = existentes[0]?.userHandle || crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.randomBytes(32).toString('base64url');

  setBounded(registerChallenges, String(user.id), {
    challenge,
    userId: String(user.id),
    userHandle,
    exp: nowFn() + REGISTER_TTL_MS
  });

  return send(res, STATUS.OK, {
    challenge,
    rp: { id: config.rpId, name: 'FitGesty' },
    user: {
      id: userHandle,
      name: user.email || user.name,
      displayName: user.name || user.email
    },
    pubKeyCredParams: [
      { type: 'public-key', alg: webauthn.ALGS.ES256 },
      { type: 'public-key', alg: webauthn.ALGS.RS256 }
    ],
    timeout: 60000,
    attestation: 'none',
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      userVerification: 'required',
      residentKey: 'preferred'
    },
    excludeCredentials: existentes.map(c => ({ type: 'public-key', id: c.credentialId }))
  }, {}, req);
}

async function handleRegisterVerify(req, res) {
  const config = checkConfigOr503(res, req);
  if (!config) return true;

  const session = requireAlunoSession(req, res, { requirePwd: true });
  if (!session) return true;
  if (await recusaAcademiaSuspensa(req, res, session)) return true;

  const limite = limits.webauthnRegisterLimiter.consume(String(session.userId));
  if (limite.blocked) return tooManyRequests(res, req, limite.retryAfterSec);

  const body = await parseBody(req);
  if (!(await exigirSenhaAtual(req, res, session, body))) return true;
  const resp = body.response || body;
  const id = body.id;
  const rawId = body.rawId || id;
  const clientDataJSON = body.clientDataJSON || resp.clientDataJSON;
  const authenticatorData = body.authenticatorData || resp.authenticatorData;
  const publicKey = body.publicKey || resp.publicKey;
  const publicKeyAlgorithm = body.publicKeyAlgorithm ?? resp.publicKeyAlgorithm;

  if (!rawId || !clientDataJSON || !authenticatorData || !publicKey || publicKeyAlgorithm == null) {
    return send(res, STATUS.BAD_REQUEST, { error: 'Dados da biometria incompletos.' }, {}, req);
  }

  const pendente = registerChallenges.get(String(session.userId));
  registerChallenges.delete(String(session.userId));

  if (!pendente || pendente.exp <= nowFn() || String(pendente.userId) !== String(session.userId)) {
    console.warn('[webauthn] falha no cadastro: desafio ausente ou expirado');
    return send(res, STATUS.BAD_REQUEST, { error: MSG_FALHA_BIOMETRIA }, {}, req);
  }

  const cdCheck = webauthn.verificarClientData(clientDataJSON, {
    tipo: 'webauthn.create',
    desafio: pendente.challenge,
    origens: config
  });
  if (!cdCheck.ok) {
    console.warn('[webauthn] falha no cadastro:', cdCheck.motivo);
    return send(res, STATUS.BAD_REQUEST, { error: MSG_FALHA_BIOMETRIA }, {}, req);
  }

  let credId;
  let rawBuf;
  let authData;
  try {
    ({ credId, rawBuf } = extractCredId(id, rawId));
    authData = webauthn.parseAuthenticatorData(webauthn.base64urlToBuffer(String(authenticatorData)));
  } catch {
    console.warn('[webauthn] falha no cadastro: authenticatorData ou rawId inválido');
    return send(res, STATUS.BAD_REQUEST, { error: MSG_FALHA_BIOMETRIA }, {}, req);
  }

  if (!webauthn.rpIdHashMatches(authData.rpIdHash, config.rpId)) {
    console.warn('[webauthn] falha no cadastro: rpIdHash divergente');
    return send(res, STATUS.BAD_REQUEST, { error: MSG_FALHA_BIOMETRIA }, {}, req);
  }
  if (!authData.flags.up || !authData.flags.uv || !authData.flags.at || !authData.credentialId) {
    console.warn('[webauthn] falha no cadastro: flags UP/UV/AT ausentes');
    return send(res, STATUS.BAD_REQUEST, { error: MSG_FALHA_BIOMETRIA }, {}, req);
  }
  if (authData.credentialId.length !== rawBuf.length || !crypto.timingSafeEqual(authData.credentialId, rawBuf)) {
    console.warn('[webauthn] falha no cadastro: credentialId divergente');
    return send(res, STATUS.BAD_REQUEST, { error: MSG_FALHA_BIOMETRIA }, {}, req);
  }

  const alg = Number(publicKeyAlgorithm);
  if (!webauthn.chavePublicaValida(publicKey, alg)) {
    console.warn('[webauthn] falha no cadastro: chave pública ou algoritmo inválido');
    return send(res, STATUS.BAD_REQUEST, { error: MSG_FALHA_BIOMETRIA }, {}, req);
  }
  const canonicalSpki = webauthn.bufferToBase64url(webauthn.base64urlToBuffer(String(publicKey)));

  try {
    await biometriaStore.registrarCredencial({
      credentialId: credId,
      userId: session.userId,
      academyId: session.academyId,
      label: resumirAparelho(req.headers['user-agent']),
      publicKey: canonicalSpki,
      alg,
      signCount: authData.signCount,
      userHandle: pendente.userHandle
    });
  } catch (err) {
    if (err.validation || err.limitReached) {
      return send(res, STATUS.CONFLICT, { error: err.message }, {}, req);
    }
    throw err;
  }

  return send(res, STATUS.OK, { ok: true, message: 'Biometria ativada neste aparelho com sucesso!' }, {}, req);
}

async function handleLoginOptions(req, res) {
  const config = checkConfigOr503(res, req);
  if (!config) return true;

  const { email } = await parseBody(req);
  const cleanEmail = normalizeEmail(email);
  const ip = security.clientIp(req);
  const emailKey = `${ip}|${cleanEmail || '_'}`;

  const blocked = [
    limits.webauthnLoginLimiter.peek(emailKey),
    limits.webauthnLoginIpLimiter.peek(ip),
    limits.webauthnOptionsIpLimiter.peek(ip)
  ].find(p => p.blocked);
  if (blocked) return tooManyRequests(res, req, blocked.retryAfterSec);

  limits.webauthnOptionsIpLimiter.record(ip);

  if (!cleanEmail || !cleanEmail.includes('@')) {
    limits.webauthnLoginLimiter.record(emailKey);
    limits.webauthnLoginIpLimiter.record(ip);
    return send(res, STATUS.BAD_REQUEST, { error: 'Digite seu e-mail para entrar com biometria.' }, {}, req);
  }

  const users = typeof db.getUsersByEmail === 'function'
    ? await db.getUsersByEmail(cleanEmail)
    : [await db.getUserByEmail(cleanEmail)].filter(Boolean);
  const alunos = users.filter(u => u && u.role === 'aluno');

  // Consultas em paralelo; Promise.all preserva a ordem dos alunos, então o resultado é o mesmo da versão sequencial.
  const listas = await Promise.all(alunos.map(aluno => biometriaStore.listarAtivasPorUsuario(aluno.id)));
  const credenciais = listas.flat();

  const challengeId = crypto.randomUUID();
  const challenge = crypto.randomBytes(32).toString('base64url');
  setBounded(loginChallenges, challengeId, {
    challenge,
    email: cleanEmail,
    userIds: alunos.map(u => String(u.id)),
    exp: nowFn() + LOGIN_TTL_MS
  });

  // Anti-oráculo: sem credencial real (e-mail inexistente ou sem biometria), allowCredentials leva UM
  // identificador sintético estável (HMAC do e-mail), do tamanho de uma credencial real, que nunca casa
  // com credencial cadastrada. Risco residual: e-mail com 2 ou mais passkeys mostra 2 ou mais entradas e
  // ainda se distingue. O comportamento do navegador com o id sintético só se valida em aparelho real.
  const allowCredentials = credenciais.length
    ? credenciais.map(c => ({ type: 'public-key', id: c.credentialId }))
    : [{ type: 'public-key', id: credencialSinteticaPara(cleanEmail) }];
  return send(res, STATUS.OK, {
    challengeId,
    challenge,
    rpId: config.rpId,
    timeout: 60000,
    userVerification: 'required',
    allowCredentials
  }, {}, req);
}

async function handleLoginVerify(req, res) {
  const config = checkConfigOr503(res, req);
  if (!config) return true;

  const body = await parseBody(req);
  const resp = body.response || body;
  const challengeId = body.challengeId;
  const cleanEmail = normalizeEmail(body.email);
  const id = body.id;
  const rawId = body.rawId || id;
  const clientDataJSON = body.clientDataJSON || resp.clientDataJSON;
  const authenticatorData = body.authenticatorData || resp.authenticatorData;
  const signature = body.signature || resp.signature;
  const userHandle = body.userHandle ?? resp.userHandle;

  const ip = security.clientIp(req);
  const emailKey = `${ip}|${cleanEmail || '_'}`;

  const blocked = [
    limits.webauthnLoginLimiter.peek(emailKey),
    limits.webauthnLoginIpLimiter.peek(ip)
  ].find(p => p.blocked);
  if (blocked) return tooManyRequests(res, req, blocked.retryAfterSec);

  const falhou = (motivoLog) => {
    limits.webauthnLoginLimiter.record(emailKey);
    limits.webauthnLoginIpLimiter.record(ip);
    console.warn('[webauthn] falha no login:', motivoLog);
    return send(res, STATUS.UNAUTHORIZED, { error: MSG_FALHA_BIOMETRIA }, {}, req);
  };

  if (!challengeId || !cleanEmail || !rawId || !clientDataJSON || !authenticatorData || !signature) {
    return falhou('dados incompletos');
  }

  // 1. Desafio existe, não expirou e é consumido (uso único).
  const pendente = loginChallenges.get(String(challengeId));
  loginChallenges.delete(String(challengeId));
  if (!pendente || pendente.exp <= nowFn()) {
    return falhou('desafio ausente, reutilizado ou expirado');
  }

  // 2. E-mail informado é o mesmo do desafio.
  if (!safeEqual(cleanEmail, pendente.email)) {
    return falhou('e-mail divergente do desafio');
  }

  // 3. Credencial existe, tem public_key e pertence ao usuário daquele e-mail.
  let credId;
  try {
    ({ credId } = extractCredId(id, rawId));
  } catch {
    return falhou('credentialId inválido');
  }

  const cred = await biometriaStore.buscarPorCredentialId(credId);
  if (!cred || !biometriaStore.credencialAtiva(cred)) {
    return falhou('credencial inexistente ou sem chave pública');
  }
  if (!pendente.userIds.includes(String(cred.userId))) {
    return falhou('credencial não pertence ao e-mail informado');
  }

  const user = await db.getUserById(cred.userId);
  if (!user || user.role !== 'aluno' || normalizeEmail(user.email) !== cleanEmail) {
    return falhou('usuário inválido para login biométrico');
  }

  // 4 e 5. type === 'webauthn.get', challenge e origem na configuração.
  const cdCheck = webauthn.verificarClientData(clientDataJSON, {
    tipo: 'webauthn.get',
    desafio: pendente.challenge,
    origens: config
  });
  if (!cdCheck.ok) {
    return falhou(cdCheck.motivo);
  }

  // 6 e 7. rpIdHash e flags UP + UV.
  let authDataBuf;
  let authData;
  try {
    authDataBuf = webauthn.base64urlToBuffer(String(authenticatorData));
    authData = webauthn.parseAuthenticatorData(authDataBuf);
  } catch {
    return falhou('authenticatorData inválido');
  }

  if (!webauthn.rpIdHashMatches(authData.rpIdHash, config.rpId)) {
    return falhou('rpIdHash divergente');
  }
  if (!authData.flags.up || !authData.flags.uv) {
    return falhou('flags UP/UV ausentes');
  }

  // 8. userHandle (quando vier) igual ao guardado.
  if (userHandle !== undefined && userHandle !== null && userHandle !== '') {
    if (!cred.userHandle || !safeEqual(String(userHandle), String(cred.userHandle))) {
      return falhou('userHandle divergente');
    }
  }

  // 9. Verificação da assinatura real.
  const sigOk = webauthn.verificarAssinatura({
    publicKeySpki: cred.publicKey,
    alg: cred.alg,
    authenticatorData: authDataBuf,
    clientDataJSON,
    signature
  });
  if (!sigOk) {
    return falhou('assinatura inválida');
  }

  // 10. Contador monotônico (aparelho que sempre envia 0 é aceito).
  if ((cred.signCount > 0 || authData.signCount > 0) && authData.signCount <= cred.signCount) {
    console.warn('[webauthn] possível clone detectado: contador não avançou');
    return falhou('contador inválido');
  }

  limits.webauthnLoginLimiter.clear(emailKey);
  await biometriaStore.atualizarUso(cred.credentialId, Math.max(cred.signCount, authData.signCount));

  let academyName = 'FitGesty Master';
  if (user.academyId) {
    const academy = await db.getAcademyById(user.academyId);
    if (!academy || academy.status !== 'Ativa') {
      return send(res, STATUS.FORBIDDEN, { error: 'Assinatura da academia suspensa.' }, {}, req);
    }
    academyName = academy.name;
  }

  let presenca = null;
  if (user.role === 'aluno' && user.memberId) {
    try {
      const member = await db.getMemberById(user.memberId);
      if (!member) {
        presenca = { registrada: false, mensagem: 'Cadastro de aluno não encontrado.' };
      } else if (String(member.status).toUpperCase() !== 'ATIVO') {
        presenca = { registrada: false, mensagem: `Presença não registrada: matrícula ${member.status}.` };
      } else {
        const fnPresenca = db.registrarPresencaBiometrica || db.registrarPassagemCatraca;
        const r = await fnPresenca({ academyId: user.academyId, alunoId: member.id, alunoNome: member.name });
        const refHora = r.desde || r.data_hora || new Date().toISOString();
        const hora = new Date(refHora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: db.TZ_APP });
        presenca = r.registrada !== false
          ? { registrada: true, tipo: 'ENTRADA', mensagem: `🟢 Presença biométrica registrada às ${hora} — Bom treino, ${member.name}!` }
          : { registrada: false, tipo: 'ENTRADA', mensagem: `✅ Você já está na academia desde as ${hora}.` };
      }
    } catch {
      presenca = { registrada: false, mensagem: 'Login feito, mas não foi possível registrar a presença agora.' };
    }
  }

  const token = auth.generateToken({
    userId: user.id,
    academyId: user.academyId,
    memberId: user.memberId,
    name: user.name,
    academyName,
    role: user.role,
    amr: 'webauthn',
    isDemo: false
  });

  return send(res, STATUS.OK, {
    role: user.role,
    name: user.name,
    academyName,
    academyId: user.academyId || null,
    memberId: user.memberId,
    isDemo: false,
    redirect: getRedirectForRole(user.role),
    presenca,
    token
  }, {}, req);
}

async function handleListarCredenciais(req, res) {
  const config = checkConfigOr503(res, req);
  if (!config) return true;

  const session = requireAlunoSession(req, res);
  if (!session) return true;
  if (await recusaAcademiaSuspensa(req, res, session)) return true;

  const lista = await biometriaStore.listarAtivasPorUsuario(session.userId);
  return send(res, STATUS.OK, lista.map(c => ({
    id: c.id,
    identificador: abreviarId(c.credentialId),
    label: c.label || 'Aparelho',
    created_at: c.createdAt,
    last_used_at: c.lastUsedAt
  })), {}, req);
}

async function handleRemoverCredencial(req, res, idRaw) {
  const config = checkConfigOr503(res, req);
  if (!config) return true;

  const session = requireAlunoSession(req, res);
  if (!session) return true;
  if (await recusaAcademiaSuspensa(req, res, session)) return true;

  let id;
  try {
    id = decodeURIComponent(idRaw);
  } catch {
    return send(res, STATUS.NOT_FOUND, { error: 'Credencial não encontrada.' }, {}, req);
  }
  if (!id || id.includes('/')) {
    return send(res, STATUS.NOT_FOUND, { error: 'Credencial não encontrada.' }, {}, req);
  }

  const removida = await biometriaStore.removerPorIdEUsuario(id, session.userId);
  if (!removida) {
    return send(res, STATUS.NOT_FOUND, { error: 'Credencial não encontrada.' }, {}, req);
  }
  return send(res, STATUS.OK, { ok: true }, {}, req);
}

// Devolve true quando a rota foi tratada (resposta enviada).
async function handle({ req, res, pathname, method }) {
  // Rotas antigas removidas: sempre devolvem 404 (inclusive sem sessão).
  if (pathname.startsWith('/api/biometric/')) {
    send(res, STATUS.NOT_FOUND, { error: 'Rota não encontrada' }, {}, req);
    return true;
  }

  if (pathname === '/api/webauthn/register-options' && method === 'POST') return handleRegisterOptions(req, res);
  if (pathname === '/api/webauthn/register-verify' && method === 'POST') return handleRegisterVerify(req, res);
  if (pathname === '/api/webauthn/login-options' && method === 'POST') return handleLoginOptions(req, res);
  if (pathname === '/api/webauthn/login-verify' && method === 'POST') return handleLoginVerify(req, res);
  if (pathname === '/api/webauthn/credenciais' && method === 'GET') return handleListarCredenciais(req, res);
  if (pathname.startsWith('/api/webauthn/credenciais/') && method === 'DELETE') {
    return handleRemoverCredencial(req, res, pathname.slice('/api/webauthn/credenciais/'.length));
  }

  return false;
}

module.exports = { handle, setClock, resetChallenges };
