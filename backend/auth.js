/*
  =============================================================================
  FitGestão — Módulo de Autenticação JWT Nativo (Zero-Dependency)
  Assinatura e verificação via HMAC-SHA256 utilizando apenas node:crypto.
  =============================================================================
*/

const crypto = require('node:crypto');

// Sem segredo padrão no código: quem lê o repositório conseguiria forjar tokens de superadmin.
// - Produção (NODE_ENV=production) SEM JWT_SECRET: o servidor recusa iniciar (um segredo aleatório
//   por processo derrubaria todas as sessões a cada reinício e mascararia a falta de configuração).
// - Desenvolvimento/teste: segredo aleatório por processo, com aviso (sessões caem ao reiniciar).
const JWT_SECRET_MIN_PROD = 32;

function resolveJwtSecret(env = process.env) {
  // Mantém o valor exatamente como configurado (não faz trim) para não invalidar tokens já emitidos.
  if (typeof env.JWT_SECRET === 'string' && env.JWT_SECRET.trim()) {
    // Em produção um segredo curto é adivinhável por força bruta offline e permite forjar token de superadmin.
    if (env.NODE_ENV === 'production' && env.JWT_SECRET.length < JWT_SECRET_MIN_PROD) {
      throw new Error(
        `[SEGURANÇA] JWT_SECRET muito curto em NODE_ENV=production (${env.JWT_SECRET.length} caracteres). ` +
        `Use uma string aleatória com no mínimo ${JWT_SECRET_MIN_PROD} caracteres e reinicie o servidor.`
      );
    }
    return env.JWT_SECRET;
  }
  if (env.NODE_ENV === 'production') {
    throw new Error(
      '[SEGURANÇA] JWT_SECRET não definido em NODE_ENV=production. ' +
      'Defina a variável de ambiente JWT_SECRET (string aleatória com 32+ caracteres) e reinicie o servidor.'
    );
  }
  if (env.NODE_ENV !== 'test') {
    console.warn('[SEGURANÇA] JWT_SECRET não definido: usando segredo aleatório deste processo (somente desenvolvimento).');
  }
  return crypto.randomBytes(48).toString('hex');
}

const JWT_SECRET = resolveJwtSecret();
const DEFAULT_EXP_SECONDS = 24 * 60 * 60; // 24 horas

// ── REVOGAÇÃO DE TOKENS (logout real) ─────────────────────────────────────
// Denylist em memória: jti -> exp (segundos). A entrada some quando o token expiraria de qualquer forma.
// Limitação conhecida: some ao reiniciar o processo e não é compartilhada entre instâncias.
const revokedJti = new Map();

function purgeRevoked(nowSec = Math.floor(Date.now() / 1000)) {
  for (const [jti, exp] of revokedJti) if (exp <= nowSec) revokedJti.delete(jti);
}
setInterval(purgeRevoked, 5 * 60 * 1000).unref();

function base64UrlEncode(str) {
  return Buffer.from(str)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str) {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  return Buffer.from(base64, 'base64').toString('utf-8');
}

function sign(headerStr, payloadStr, secret = JWT_SECRET) {
  const data = `${headerStr}.${payloadStr}`;
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(data);
  return hmac.digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function generateToken(payload, expiresInSeconds = DEFAULT_EXP_SECONDS) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  // jti único por token: permite revogá-lo no logout sem invalidar as demais sessões do usuário.
  const fullPayload = { ...payload, jti: crypto.randomUUID(), exp };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(fullPayload));
  const signature = sign(encodedHeader, encodedPayload);

  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

function verifyToken(token, secret = JWT_SECRET) {
  if (!token || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signatureB64] = parts;
  const expectedSignature = sign(headerB64, payloadB64, secret);

  const sigBuffer = Buffer.from(signatureB64);
  const expBuffer = Buffer.from(expectedSignature);

  if (sigBuffer.length !== expBuffer.length || !crypto.timingSafeEqual(sigBuffer, expBuffer)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(payloadB64));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null; // Token expirado
    }
    if (payload.jti && revokedJti.has(payload.jti)) {
      return null; // Token revogado (logout)
    }
    return payload;
  } catch {
    return null;
  }
}

// Revoga o token (assinatura válida exigida). Devolve true se passou a constar na denylist.
function revokeToken(token) {
  const payload = verifyToken(token);
  if (!payload || !payload.jti) return false;
  revokedJti.set(payload.jti, payload.exp || Math.floor(Date.now() / 1000) + DEFAULT_EXP_SECONDS);
  return true;
}

module.exports = {
  generateToken,
  verifyToken,
  revokeToken,
  resolveJwtSecret,
  JWT_SECRET
};
