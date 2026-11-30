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
  // Lista mais curta que N: TRUST_PROXY excede os saltos reais, então toda a lista é controlada pelo
  // cliente. Nesse caso o único dado confiável é o endereço da conexão.
  if (chain.length < hops) return socketIp;
  return chain[chain.length - hops];
}

// Em produção sem TRUST_PROXY o IP visto é o do proxy da plataforma: todos os clientes dividem
// o mesmo contador e um bloqueio por IP vira bloqueio global. Só avisa (log); não derruba o servidor.
function warnTrustProxyAusente(env = process.env, log = console.warn) {
  if (!isProduction(env)) return false;
  const hops = Number.parseInt(env.TRUST_PROXY, 10);
  if (Number.isInteger(hops) && hops >= 1) return false;
  log('[SEGURANÇA] TRUST_PROXY ausente em produção: o IP do cliente será o do proxy e um bloqueio de login valerá para todos. Defina TRUST_PROXY=1 (Render/Heroku/Nginx único).');
  return true;
}

// ── RATE LIMITING EM MEMÓRIA ──────────────────────────────────────────────
// Janela fixa por chave. `now` é injetável para teste. Limitação: estado por processo (não distribuído)
// e perdido ao reiniciar; em mais de uma instância o limite efetivo é N x max.
// Mapa saturado (maxKeys chaves vivas): fail-open para chave NOVA (não bloqueia, não grava) e nunca
// evicta chave viva. Fail-closed aqui seria DoS global: bastaria encher o mapa para barrar todo mundo.
// Todas as chaves usam a mesma janela e resetAt = now()+windowMs na criação, então a ordem de inserção
// do Map é também a ordem de expiração: a expiração só olha a frente do Map (custo O(expiradas)),
// nunca varre o mapa inteiro por requisição.
function createRateLimiter({ max, windowMs, now = Date.now, maxKeys = 10000 }) {
  const entries = new Map(); // chave -> { count, resetAt }, em ordem de inserção = ordem de expiração

  function live(key) {
    const e = entries.get(key);
    if (!e) return null;
    if (e.resetAt <= now()) {
      entries.delete(key);
      return null;
    }
    return e;
  }

  // Remove só as expiradas, da frente do Map; para na primeira ainda viva.
  function sweep() {
    const t = now();
    for (const [k, e] of entries) {
      if (e.resetAt > t) break;
      entries.delete(k);
    }
  }

  // Mapa cheio de chaves VIVAS mesmo após expirar as vencidas? Custo O(expiradas + 1): o sweep para na
  // primeira viva e size é O(1). Nunca evicta chave viva: contador com falhas recentes (ex.: vítima com
  // 4/5) não pode ser liberado para dar lugar a chave nova.
  function saturado() {
    if (entries.size < maxKeys) return false;
    sweep();
    return entries.size >= maxKeys;
  }

  const timer = setInterval(sweep, Math.max(1000, Math.min(windowMs, 60 * 1000)));
  if (typeof timer.unref === 'function') timer.unref();

  return {
    // Já estourou o limite? Não altera o contador. Chave sem contador vivo nunca está bloqueada,
    // mesmo com o mapa saturado (senão um atacante com muitas chaves bloquearia todo mundo).
    peek(key) {
      const e = live(key);
      if (e && e.count >= max) {
        return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((e.resetAt - now()) / 1000)) };
      }
      return { blocked: false, retryAfterSec: 0 };
    },
    // Registra uma ocorrência (falha de login, requisição...). Com o mapa saturado a chave NOVA não é
    // gravada (devolve 0): teto de memória preservado e nenhum contador vivo é descartado.
    // Trade-off: chaves novas ficam sem contagem enquanto o mapa estiver cheio; as já contadas seguem limitadas.
    record(key) {
      let e = live(key);
      if (!e) {
        if (saturado()) return 0;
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
  warnTrustProxyAusente,
  createRateLimiter
};
