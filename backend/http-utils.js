/*
  =============================================================================
  FitGesty — Utilitários HTTP compartilhados pelo servidor e pelas rotas
  Resposta JSON, leitura de corpo, sessão (Bearer para a API, cookie só para o
  portão das páginas HTML) e erros com status seguro para o cliente.
  =============================================================================
*/

const crypto = require('node:crypto');
const auth = require('./auth');
const security = require('./security');

const STATUS = {
  OK: 200,
  CREATED: 201,
  NO_CONTENT: 204,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  TOO_MANY_REQUESTS: 429,
  SERVER_ERROR: 500
};

// Erro com status HTTP e mensagem seguros para exibir ao cliente (entrada inválida, payload grande...).
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

function send(res, status, payload, headers = {}, req = null) {
  const body = payload === undefined ? '' : JSON.stringify(payload, null, 2);
  // CORS e cabeçalhos de segurança já foram aplicados via setHeader no início da requisição.
  const responseHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': security.NO_STORE,
    'Pragma': 'no-cache',
    ...headers
  };

  // O cookie de sessão só serve ao portão das páginas HTML (a API exige Bearer).
  if (payload && typeof payload.token === 'string') {
    responseHeaders['Set-Cookie'] = security.sessionCookie(payload.token, req || res.req);
  }

  res.writeHead(status, responseHeaders);
  res.end(body);
}

function escapeHtml(str) {
  if (typeof str !== 'string') return str;
  return str.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]));
}

const MAX_BODY_BYTES = 1_000_000;

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    let rejected = false;
    req.on('data', chunk => {
      if (rejected) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        rejected = true;
        // Não destrói o socket: o cliente precisa receber o 413. Chunks seguintes são descartados.
        reject(new HttpError(STATUS.PAYLOAD_TOO_LARGE, 'Payload muito grande.'));
        return;
      }
      body += chunk;
    });
    req.on('end', () => {
      if (rejected) return;
      if (!body) return resolve({});
      try {
        const parsed = JSON.parse(body);
        if (parsed === null || typeof parsed !== 'object') throw new Error('corpo não é objeto');
        resolve(parsed);
      } catch {
        reject(new HttpError(STATUS.BAD_REQUEST, 'JSON inválido.'));
      }
    });
    req.on('error', () => {
      if (rejected) return;
      rejected = true;
      reject(new HttpError(STATUS.BAD_REQUEST, 'Requisição interrompida.'));
    });
  });
}

// Cookie -> usado SOMENTE no portão das páginas HTML (nunca para autenticar /api/*).
function getBrowserSession(req) {
  const cookieHeader = String(req?.headers?.cookie || '');
  const cookie = cookieHeader.split(';').map(part => part.trim())
    .find(part => part.startsWith(`${security.SESSION_COOKIE}=`));
  if (!cookie) return null;
  try {
    return auth.verifyToken(decodeURIComponent(cookie.slice(security.SESSION_COOKIE.length + 1)));
  } catch {
    return null;
  }
}

function getBearerToken(req) {
  const authHeader = String(req.headers['authorization'] || '');
  if (!/^Bearer /i.test(authHeader)) return null;
  const token = authHeader.slice(7).trim();
  if (!token || token === 'null' || token === 'undefined') return null;
  return token;
}

// A API autentica EXCLUSIVAMENTE pelo header Authorization: Bearer. O cookie sozinho não autentica:
// isso isola a sessão por aba (sessionStorage) e elimina CSRF por cookie ambiente.
function getSession(req) {
  const token = getBearerToken(req);
  return token ? auth.verifyToken(token) : null;
}

function getRedirectForRole(role) {
  if (role === 'superadmin') return '/superadmin.html';
  if (role === 'admin') return '/admin.html';
  if (role === 'funcionario') return '/funcionario.html';
  return '/aluno.html';
}

// Comparação em tempo constante (hash antes, para tamanhos diferentes não vazarem por timing).
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

module.exports = {
  STATUS,
  HttpError,
  send,
  escapeHtml,
  parseBody,
  getBrowserSession,
  getBearerToken,
  getSession,
  getRedirectForRole,
  safeEqual
};
