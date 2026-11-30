/*
  =============================================================================
  FitGesty — Camada de segurança HTTP (zero dependências)
  Cabeçalhos de segurança/CSP, CORS por allowlist, cookie de sessão, IP do
  cliente e rate limiting em memória. Funções puras ou sem estado global, para
  serem testadas sem abrir porta.
  =============================================================================
*/

const SESSION_COOKIE = 'fit_session';

// ── CONTENT-SECURITY-POLICY ───────────────────────────────────────────────
// Sem 'unsafe-inline' (Onda 9): nada de <script> ou <style> inline, nem onclick=/style= em markup.
// As ações usam delegação (fg-acoes.js, data-acao) e estilos são classes (fg-utilitarios.css).
// Novo código NÃO deve reintroduzir handlers inline: o teste test/csp.test.js vigia isso.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'"
].join('; ');

// WebAuthn (publickey-credentials-*) não é listado de propósito: o padrão ('self') já permite a
// biometria na própria origem. Só desligamos o que o produto não usa.
const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=()';

const NO_STORE = 'no-store, no-cache, must-revalidate, private';

function isProduction(env = process.env) {
  return env.NODE_ENV === 'production';
}

// Cabeçalhos aplicados a TODAS as respostas (API, estáticos, redirects, erros).
function applySecurityHeaders(res, env = process.env) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Cache-Control', NO_STORE);
  res.setHeader('Pragma', 'no-cache');
  if (isProduction(env)) {
    // Em produção o tráfego chega por TLS (proxy da plataforma); instrui o navegador a só usar HTTPS.
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
}

// ── CORS ──────────────────────────────────────────────────────────────────
// Mesma origem por padrão: sem ALLOWED_ORIGINS nenhum cabeçalho Access-Control-Allow-* é emitido
// (o navegador bloqueia leituras cross-origin). `Vary: Origin` sempre, para caches não misturarem respostas.
function getAllowedOrigins(env = process.env) {
  return String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(o => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function applyCors(req, res, env = process.env) {
  res.setHeader('Vary', 'Origin');
  const origin = String(req.headers?.origin || '').trim().replace(/\/+$/, '');
  if (!origin || !getAllowedOrigins(env).includes(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '600');
  return true;
}

// ── COOKIE DE SESSÃO (apenas portão das páginas HTML) ─────────────────────
// Cookie de SESSÃO: sem Max-Age/Expires, morre ao fechar o navegador. HttpOnly: o JS da página não lê.
// SameSite=Lax e NÃO Strict de propósito: com Strict o cookie não acompanha a navegação vinda de um
// link externo (e-mail, WhatsApp, Google) para /login ou /admin, e o usuário cairia sempre como "deslogado".
// Lax ainda bloqueia o envio em POST/subrequisições cross-site. A API NÃO aceita este cookie: exige Bearer.
function isSecureRequest(req, env = process.env) {
  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
  return forwardedProto === 'https' || isProduction(env);
}

function sessionCookie(token, req, env = process.env) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${isSecureRequest(req, env) ? '; Secure' : ''}`;
}

function clearSessionCookie(req, env = process.env) {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax${isSecureRequest(req, env) ? '; Secure' : ''}`;
}

// ── IP DO CLIENTE ─────────────────────────────────────────────────────────
// X-Forwarded-For só é confiável atrás de proxy conhecido: TRUST_PROXY=N (N = nº de proxies na frente;
// TRUST_PROXY=1 serve para Render/Heroku/Nginx único). Cada proxy ACRESCENTA o IP que viu à direita,
// então o cliente real é o N-ésimo a partir da direita (o que vem antes pode ser forjado pelo cliente).
function clientIp(req, env = process.env) {
  const socketIp = String(req.socket?.remoteAddress || req.connection?.remoteAddress || 'desconhecido');
  const hops = Number.parseInt(env.TRUST_PROXY, 10);
  if (!Number.isInteger(hops) || hops < 1) return socketIp;
  const chain = String(req.headers?.['x-forwarded-for'] || '')
    .split(',').map(p => p.trim()).filter(Boolean);
  if (!chain.length) return socketIp;
  return chain[Math.max(0, chain.length - hops)];
}

// ── RATE LIMITING EM MEMÓRIA ──────────────────────────────────────────────
// Janela fixa por chave. `now` é injetável para teste. Limitação: estado por processo (não distribuído)
// e perdido ao reiniciar; em mais de uma instância o limite efetivo é N x max.
function createRateLimiter({ max, windowMs, now = Date.now, maxKeys = 10000 }) {
  const entries = new Map(); // chave -> { count, resetAt }

  function live(key) {
    const e = entries.get(key);
    if (!e) return null;
    if (e.resetAt <= now()) {
      entries.delete(key);
      return null;
    }
    return e;
  }

  function sweep() {
    const t = now();
    for (const [k, e] of entries) if (e.resetAt <= t) entries.delete(k);
  }
  const timer = setInterval(sweep, Math.max(1000, Math.min(windowMs, 60 * 1000)));
  if (typeof timer.unref === 'function') timer.unref();

  return {
    // Já estourou o limite? Não altera o contador.
    peek(key) {
      const e = live(key);
      if (e && e.count >= max) {
        return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((e.resetAt - now()) / 1000)) };
      }
      return { blocked: false, retryAfterSec: 0 };
    },
    // Registra uma ocorrência (falha de login, requisição...).
    record(key) {
      let e = live(key);
      if (!e) {
        if (entries.size >= maxKeys) {
          sweep();
          // Ainda cheio: descarta a entrada mais antiga (ordem de inserção) para limitar a memória.
          if (entries.size >= maxKeys) entries.delete(entries.keys().next().value);
        }
        e = { count: 0, resetAt: now() + windowMs };
        entries.set(key, e);
      }
      e.count += 1;
      return e.count;
    },
    // peek + record numa chamada: usado quando TODA requisição conta (captura de leads).
    consume(key) {
      const p = this.peek(key);
      if (p.blocked) return p;
      this.record(key);
      return p;
    },
    clear(key) { entries.delete(key); },
    reset() { entries.clear(); },
    size() { return entries.size; }
  };
}

module.exports = {
  SESSION_COOKIE,
  CSP,
  PERMISSIONS_POLICY,
  NO_STORE,
  applySecurityHeaders,
  applyCors,
  getAllowedOrigins,
  sessionCookie,
  clearSessionCookie,
  clientIp,
  createRateLimiter
};
