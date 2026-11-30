/*
  =============================================================================
  FitGesty — Rotas de sessão e públicas
  /api/login (com rate limit), /api/logout (revoga o token), /api/auth/me e
  /api/leads/capturar (única escrita pública, com rate limit por IP).
  =============================================================================
*/

const db = require('../db');
const dbCore = require('../db-core');
const auth = require('../auth');
const security = require('../security');
const limits = require('../rate-limits');
const { validateLeadPayload } = require('../leads-validation');
const { validateStudentLeadPayload } = require('../captacao-validation');
const { validatePedidoPrivacidade } = require('../privacidade-validation');
const {
  STATUS, send, parseBody, getSession, getBearerToken, getBrowserSession,
  getRedirectForRole, safeEqual, checkAcademyActive
} = require('../http-utils');

// Modo demonstração por API (/api/login com demoRole) emitia token isDemo sem credencial alguma.
// Desligado por padrão; só existe com ALLOW_DEMO_LOGIN=1 (ambiente de demonstração controlado).
// O frontend não usa mais esse atalho (os botões da LP agora agendam uma demonstração).
function demoLoginEnabled() {
  return process.env.ALLOW_DEMO_LOGIN === '1';
}

// Hash fixo (gerado uma vez) usado só para equalizar o tempo de login de e-mails inexistentes.
let hashFicticioCache = null;
function hashFicticio() {
  if (!hashFicticioCache) {
    const senha = require('node:crypto').randomBytes(16).toString('hex');
    hashFicticioCache = typeof db.hashPassword === 'function' && db.hashPassword !== dbCore.hashPassword
      ? Promise.resolve(db.hashPassword(senha))
      : dbCore.hashPasswordAsync(senha);
  }
  return hashFicticioCache;
}

// scrypt assíncrono no login (~40 ms por verificação não pode travar o event loop). O db.js reexporta a
// versão síncrona; quando ela é a real usamos a assíncrona do db-core (mesmo formato de hash e mesmas
// respostas). Um db substituído (dublê de teste) segue pelo seu próprio verifyPassword.
function verificarSenha(senha, hash) {
  return db.verifyPassword === dbCore.verifyPassword
    ? dbCore.verifyPasswordAsync(senha, hash)
    : Promise.resolve(db.verifyPassword(senha, hash));
}

function tooManyRequests(res, req, retryAfterSec, message) {
  return send(res, STATUS.TOO_MANY_REQUESTS, { error: message, retryAfterSec }, { 'Retry-After': String(retryAfterSec) }, req);
}

// ── LOGOUT REAL ───────────────────────────────────────────────────────────
// Revoga o token do Bearer (e o do cookie, se for outro) e apaga o cookie. Idempotente:
// sem token válido ainda responde 200 e limpa o cookie (o cliente precisa conseguir sair sempre).
function handleLogout(req, res) {
  const bearer = getBearerToken(req);
  if (bearer) auth.revokeToken(bearer);
  const cookieSession = getBrowserSession(req);
  if (cookieSession?.jti) {
    const raw = String(req.headers.cookie || '').split(';').map(p => p.trim())
      .find(p => p.startsWith(`${security.SESSION_COOKIE}=`));
    if (raw) {
      try { auth.revokeToken(decodeURIComponent(raw.slice(security.SESSION_COOKIE.length + 1))); } catch { /* cookie malformado */ }
    }
  }
  return send(res, STATUS.OK, { ok: true }, { 'Set-Cookie': security.clearSessionCookie(req) }, req);
}

// ── LOGIN UNIFICADO (MESTRE / ACADEMIA CLIENTE / ALUNO) ───────────────────
async function handleLogin(req, res) {
  const { email, password, demoRole, academyId: selectedAcademyId } = await parseBody(req);

  if (demoRole === 'admin' && demoLoginEnabled()) {
    const token = auth.generateToken({
      userId: 'demo-admin',
      academyId: 'demo-academy',
      memberId: null,
      name: 'Gestor Demo',
      academyName: 'Academia Demonstração',
      role: 'admin',
      isDemo: true
    });
    return send(res, STATUS.OK, {
      role: 'admin',
      name: 'Gestor Demo',
      academyName: 'Academia Demonstração',
      isDemo: true,
      redirect: '/admin.html',
      token
    }, {}, req);
  }

  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = String(password || '').trim();

  if (!cleanEmail || !cleanPassword) {
    return send(res, STATUS.BAD_REQUEST, { error: 'Informe seu e-mail e senha.' }, {}, req);
  }

  // Rate limit: bloqueia ANTES de verificar a senha (não gasta scrypt nem confirma acerto durante o bloqueio).
  const ip = security.clientIp(req);
  const emailKey = `${ip}|${cleanEmail}`;
  // Contador por conta (independente do IP): cobre muitos IPs contra o mesmo e-mail. Chave truncada
  // para um e-mail gigante não ocupar memória no mapa.
  const accountKey = cleanEmail.slice(0, 254);
  const blocked = [
    limits.loginLimiter.peek(emailKey),
    limits.loginIpLimiter.peek(ip),
    limits.loginAccountLimiter.peek(accountKey)
  ].find(p => p.blocked);
  if (blocked) {
    return tooManyRequests(res, req, blocked.retryAfterSec, 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.');
  }
  const loginFalhou = () => {
    limits.loginLimiter.record(emailKey);
    limits.loginIpLimiter.record(ip);
    limits.loginAccountLimiter.record(accountKey);
    return send(res, STATUS.UNAUTHORIZED, { error: 'E-mail ou senha inválidos.' }, {}, req);
  };

  const masterEmail = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const masterPass = (process.env.SUPER_ADMIN_PASSWORD || '').trim();

  if (masterEmail && masterPass && cleanEmail === masterEmail && safeEqual(cleanPassword, masterPass)) {
    limits.loginLimiter.clear(emailKey);
    const token = auth.generateToken({
      userId: 'superadmin-master',
      academyId: null,
      memberId: null,
      name: 'Dono FitGesty (Login Mestre)',
      academyName: 'FitGesty Master',
      role: 'superadmin',
      amr: 'pwd',
      isDemo: false
    });

    return send(res, STATUS.OK, {
      role: 'superadmin',
      name: 'Dono FitGesty (Login Mestre)',
      academyName: 'FitGesty Master',
      isDemo: false,
      redirect: '/superadmin.html',
      token
    }, {}, req);
  }

  const matchingUsers = typeof db.getUsersByEmail === 'function'
    ? await db.getUsersByEmail(cleanEmail)
    : [await db.getUserByEmail(cleanEmail)].filter(Boolean);

  if (!matchingUsers.length) {
    // E-mail inexistente: gasta o mesmo custo de scrypt para não revelar o cadastro pelo tempo de resposta.
    await verificarSenha(cleanPassword, await hashFicticio());
    return loginFalhou();
  }

  const resultados = await Promise.all(matchingUsers.map(u => verificarSenha(cleanPassword, u.passwordHash)));
  const validUsers = matchingUsers.filter((_, i) => resultados[i]);
  if (!validUsers.length) return loginFalhou();

  // Hash legado (texto puro/SHA-256) validou: regrava em scrypt agora. Falha na regravação não barra o login.
  if (typeof db.upgradeLegacyPassword === 'function') {
    for (const u of validUsers) {
      try { await db.upgradeLegacyPassword(u, cleanPassword); } catch (err) {
        console.error('[login] migração de hash legado falhou:', err?.code || '', err?.message || String(err));
      }
    }
  }

  // Senha correta: zera as falhas desta combinação IP+e-mail. O contador por conta NÃO é zerado: quem
  // acerta a senha não devolve o orçamento de palpites a quem ataca a mesma conta de outros IPs.
  limits.loginLimiter.clear(emailKey);

  let user = validUsers[0];
  if (validUsers.length > 1) {
    if (selectedAcademyId) {
      user = validUsers.find(u => String(u.academyId) === String(selectedAcademyId)) || validUsers[0];
    } else {
      const opcoes = await Promise.all(validUsers.map(async (u) => {
        const ac = u.academyId ? await db.getAcademyById(u.academyId) : null;
        return { academyId: u.academyId, academyName: ac?.name || 'Academia', role: u.role };
      }));
      return send(res, STATUS.OK, { multipleAcademies: true, options: opcoes }, {}, req);
    }
  }

  let academyName = 'FitGesty Master';
  if (user.academyId) {
    const academy = await db.getAcademyById(user.academyId);
    if (!academy || academy.status !== 'Ativa') {
      return send(res, STATUS.FORBIDDEN, { error: 'A assinatura desta academia está suspensa. Entre em contato com o suporte FitGesty.' }, {}, req);
    }
    academyName = academy.name;
  }

  const token = auth.generateToken({
    userId: user.id,
    academyId: user.academyId,
    memberId: user.memberId,
    name: user.name,
    academyName,
    role: user.role,
    amr: 'pwd',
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
    token
  }, {}, req);
}

// ── VALIDAÇÃO DE SESSÃO ATIVA (/api/auth/me) ──────────────────────────────
// Revalida como as rotas de sessão: academia suspensa 403; usuário/membro excluído 401. Sem isso o
// auth-guard liberava a página para um token emitido antes da suspensão ou da exclusão.
async function handleMe(req, res) {
  const activeSession = getSession(req);
  if (!activeSession) {
    return send(res, STATUS.UNAUTHORIZED, { error: 'Sessão inválida ou expirada.' }, {}, req);
  }
  const academia = await checkAcademyActive(activeSession);
  if (!academia.ok) return send(res, academia.status, { error: academia.error }, {}, req);
  return send(res, STATUS.OK, {
    id: activeSession.userId,
    memberId: activeSession.memberId || null,
    academyId: activeSession.academyId || null,
    name: activeSession.name,
    academyName: activeSession.academyName,
    role: activeSession.role,
    isDemo: Boolean(activeSession.isDemo)
  }, {}, req);
}

// ── CAPTURA DE LEADS DO CHATBOT (ÚNICA ROTA DE ESCRITA PÚBLICA) ───────────
// Grava o texto cru (validado por lista fechada e limites de tamanho em leads-validation.js).
// O escape de HTML acontece exclusivamente na exibição (frontend), evitando dupla codificação.
async function handleLeadCapture(req, res) {
  const limite = limits.leadsLimiter.consume(security.clientIp(req));
  if (limite.blocked) {
    return tooManyRequests(res, req, limite.retryAfterSec, 'Muitos envios em sequência. Tente novamente em alguns minutos.');
  }

  const payload = await parseBody(req);
  const { error, value } = validateLeadPayload(payload);
  if (error) {
    return send(res, STATUS.BAD_REQUEST, { error }, {}, req);
  }

  const lead = await db.insertLead(value);
  return send(res, STATUS.CREATED, { ok: true, leadId: lead.id }, {}, req);
}

// ── CAPTAÇÃO PÚBLICA DE ALUNOS (BUSCA DE ACADEMIAS PRO & ENVIO AO DONO) ─────
async function handleCaptacaoAcademias(req, res, searchParams) {
  const limite = limits.captacaoBuscaLimiter.consume(security.clientIp(req));
  if (limite.blocked) {
    return tooManyRequests(res, req, limite.retryAfterSec, 'Muitas buscas em sequência. Aguarde alguns instantes.');
  }

  const cidade = String((searchParams && searchParams.get('cidade')) || '').trim();
  if (cidade.length < 2 || cidade.length > 80) {
    return send(res, STATUS.BAD_REQUEST, { error: 'Informe pelo menos 2 caracteres da cidade.' }, {}, req);
  }

  const lista = await db.searchActiveProAcademiesByCity(cidade);
  return send(res, STATUS.OK, lista, {}, req);
}

async function handleCaptacaoAluno(req, res) {
  const limite = limits.captacaoLimiter.consume(security.clientIp(req));
  if (limite.blocked) {
    return tooManyRequests(res, req, limite.retryAfterSec, 'Muitos envios em sequência. Tente novamente em alguns minutos.');
  }

  const payload = await parseBody(req);
  const { error, value } = validateStudentLeadPayload(payload);
  if (error) {
    return send(res, STATUS.BAD_REQUEST, { error }, {}, req);
  }

  const academy = await db.getAcademyById(value.academy_id);
  const cidadeOk = academy && String(academy.cidade || '').trim().length > 0;
  if (!academy || academy.plan !== 'Pro' || academy.status !== 'Ativa' || !cidadeOk) {
    return send(res, STATUS.BAD_REQUEST, { error: 'Academia indisponível para captação.' }, {}, req);
  }

  await db.insertStudentLead(value);
  return send(res, STATUS.CREATED, { ok: true }, {}, req);
}

// ── PEDIDOS DE PRIVACIDADE (LGPD) — público, com rate limit por IP ──────────
// Endereço mostrado ao titular após o pedido: vem do ambiente (nunca do código).
// Ausente ou fora do formato = sem e-mail na resposta.
function contatoPrivacidade() {
  const v = String(process.env.PRIVACY_CONTACT_EMAIL || '').trim();
  return v.length <= 160 && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(v) ? v : null;
}

async function handlePedidoPrivacidade(req, res) {
  const limite = limits.privacidadeLimiter.consume(security.clientIp(req));
  if (limite.blocked) {
    return tooManyRequests(res, req, limite.retryAfterSec, 'Muitos pedidos em sequência. Tente novamente mais tarde.');
  }
  const payload = await parseBody(req);
  const { error, value } = validatePedidoPrivacidade(payload);
  if (error) {
    return send(res, STATUS.BAD_REQUEST, { error }, {}, req);
  }
  await db.insertPedidoPrivacidade(value);
  const contato = contatoPrivacidade();
  return send(res, STATUS.CREATED, {
    ok: true,
    mensagem: 'Pedido registrado. A equipe FitGesty analisa e responde pelo contato informado, dentro do prazo legal.',
    ...(contato ? { contato } : {})
  }, {}, req);
}

// Rotas que NÃO exigem sessão. Devolve true quando tratou a requisição.
async function handle({ req, res, pathname, method, searchParams }) {
  if (pathname === '/api/logout' && method === 'POST') { handleLogout(req, res); return true; }
  if (pathname === '/api/login' && method === 'POST') { await handleLogin(req, res); return true; }
  if (pathname === '/api/auth/me' && method === 'GET') { await handleMe(req, res); return true; }
  if (pathname === '/api/leads/capturar' && method === 'POST') { await handleLeadCapture(req, res); return true; }
  if (pathname === '/api/captacao/academias' && method === 'GET') { await handleCaptacaoAcademias(req, res, searchParams); return true; }
  if (pathname === '/api/captacao/aluno' && method === 'POST') { await handleCaptacaoAluno(req, res); return true; }
  if (pathname === '/api/privacidade/pedidos' && method === 'POST') { await handlePedidoPrivacidade(req, res); return true; }
  return false;
}

module.exports = { handle, demoLoginEnabled };
