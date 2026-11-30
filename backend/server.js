/*
  =============================================================================
  FitGesty — Backend SaaS Multi-Tenant V3.2 (Blindado contra IDOR e Vazamento LGPD)
  Super Admin (Login Mestre) -> Academias Clientes (Admin) -> Alunos

  Este arquivo só monta o pipeline HTTP (cabeçalhos de segurança, CORS, portão
  das páginas HTML, despacho das rotas e tratamento de erro). As rotas vivem em
  backend/routes/*, o JWT em auth.js e a camada de segurança em security.js.
  =============================================================================
*/

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db');
const security = require('./security');
const { resetRateLimits } = require('./rate-limits');
const {
  STATUS, HttpError, send, getBrowserSession, getSession, getRedirectForRole, checkAcademyActive
} = require('./http-utils');
const publicRoutes = require('./routes/public-routes');
const biometricRoutes = require('./routes/biometric-routes');
const superadminRoutes = require('./routes/superadmin-routes');
const alunoRoutes = require('./routes/aluno-routes');
const gestaoRoutes = require('./routes/gestao-routes');
const crudRoutes = require('./routes/crud-routes');

const PORT = Number(process.env.PORT || 3000);
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'frontend', 'public');
const FONTS_DIR = path.join(PUBLIC_DIR, 'assets', 'fonts');

// Rotas que exigem sessão, na ordem de despacho. Cada módulo devolve true quando tratou a requisição.
const SESSION_ROUTES = [superadminRoutes, alunoRoutes, gestaoRoutes, crudRoutes];

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8'
};

// Páginas protegidas -> perfis que o portão de HTML aceita (o cookie só serve a este portão;
// a revalidação de verdade acontece no auth-guard.js via /api/auth/me com o Bearer da aba).
const PROTECTED_PAGES = {
  'admin.html': ['admin'],
  'funcionario.html': ['admin', 'funcionario'],
  'aluno.html': ['aluno'],
  'superadmin.html': ['superadmin']
};

const CLEAN_ROUTES = {
  '/admin': '/admin.html',
  '/aluno': '/aluno.html',
  '/superadmin': '/superadmin.html',
  '/funcionario': '/funcionario.html',
  '/login': '/login.html'
};

const IMAGENS_CACHEAVEIS = new Set(['.jpg', '.jpeg', '.png', '.svg', '.webp', '.ico']);

function sendStatic(res, filePath, req = null) {
  const ext = path.extname(filePath).toLowerCase();
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(STATUS.NOT_FOUND, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Arquivo não encontrado');
      return;
    }
    // Segurança (CSP, nosniff, X-Frame-Options...) já foi aplicada via setHeader no início da requisição.
    const isFontWoff2 = ext === '.woff2' && filePath.startsWith(FONTS_DIR + path.sep);
    if (isFontWoff2) {
      if (typeof res.removeHeader === 'function') res.removeHeader('Pragma');
      res.writeHead(STATUS.OK, {
        'Content-Type': CONTENT_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=2592000'
      });
    } else if (ext === '.js' || ext === '.css') {
      // Revalida a cada uso (no-cache + ETag): o navegador recebe 304 quando o arquivo não mudou.
      const etag = '"' + require('crypto').createHash('sha1').update(content).digest('base64url').slice(0, 20) + '"';
      if (req && req.headers && req.headers['if-none-match'] === etag) {
        res.writeHead(304, { 'ETag': etag, 'Cache-Control': 'no-cache' });
        res.end();
        return;
      }
      res.writeHead(STATUS.OK, {
        'Content-Type': CONTENT_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        'ETag': etag
      });
    } else if (IMAGENS_CACHEAVEIS.has(ext)) {
      // Imagens estáticas da landing: 1 dia de cache (HTML e JSON seguem no-store).
      res.writeHead(STATUS.OK, {
        'Content-Type': CONTENT_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=86400'
      });
    } else {
      res.writeHead(STATUS.OK, {
        'Content-Type': CONTENT_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': security.NO_STORE,
        'Pragma': 'no-cache'
      });
    }
    res.end(content);
  });
}

const WEBAUTHN_COM_SESSAO = /^\/api\/webauthn\/(register-options|register-verify|credenciais)(\/|$)/;

async function handleApi(req, res, url) {
  const { method } = req;
  const { pathname, searchParams } = url;
  const ctx = { req, res, url, pathname, method, searchParams };

  if (method === 'OPTIONS') return send(res, STATUS.NO_CONTENT, undefined, {}, req);

  if (await publicRoutes.handle(ctx)) return;

  // WebAuthn autenticado (cadastro, listagem, remoção): academia suspensa não escreve nem lista.
  // login-options/login-verify são públicos (sem sessão) e fazem a própria checagem.
  if (WEBAUTHN_COM_SESSAO.test(pathname)) {
    const webSession = getSession(req);
    if (webSession) {
      const academia = await checkAcademyActive(webSession);
      if (!academia.ok) return send(res, academia.status, { error: academia.error }, {}, req);
    }
  }
  if (await biometricRoutes.handle(ctx)) return;

  // ══════════════════════════════════════════════════════════════════════════
  // A PARTIR DESTE PONTO, TODAS AS ROTAS EXIGEM SESSÃO (Authorization: Bearer)
  // O cookie fit_session NÃO autentica a API.
  // ══════════════════════════════════════════════════════════════════════════
  const session = getSession(req);
  if (!session) {
    return send(res, STATUS.UNAUTHORIZED, { error: 'Acesso não autorizado. Faça login para continuar.' }, {}, req);
  }
  ctx.session = session;
  ctx.isDemo = session.isDemo === true;

  // Revalida a academia a cada requisição (cache curto): token emitido antes da suspensão não vale mais.
  const academia = await checkAcademyActive(session);
  if (!academia.ok) return send(res, academia.status, { error: academia.error }, {}, req);

  if (ctx.isDemo && session.role !== 'admin') {
    return send(res, STATUS.FORBIDDEN, { error: 'Perfil de demonstração inválido.' }, {}, req);
  }

  for (const routes of SESSION_ROUTES) {
    if (await routes.handle(ctx)) return;
  }
  return send(res, STATUS.NOT_FOUND, { error: 'Rota não encontrada' }, {}, req);
}

// Portão de HTML: devolve true se redirecionou (a página NÃO deve ser servida).
function gateProtectedPage(req, res, relativePath) {
  const allowedRoles = PROTECTED_PAGES[relativePath];
  if (!allowedRoles) return false;

  const browserSession = getBrowserSession(req);
  if (!browserSession || !browserSession.role) {
    res.writeHead(302, {
      Location: '/login.html',
      'Set-Cookie': security.clearSessionCookie(req),
      'Cache-Control': security.NO_STORE,
      'Pragma': 'no-cache'
    });
    res.end();
    return true;
  }

  const roleAllowed = allowedRoles.includes(browserSession.role);
  const demoAllowed = !browserSession.isDemo || (relativePath === 'admin.html' && browserSession.role === 'admin');
  if (!roleAllowed || !demoAllowed) {
    res.writeHead(302, {
      Location: getRedirectForRole(browserSession.role),
      'Cache-Control': security.NO_STORE,
      'Pragma': 'no-cache'
    });
    res.end();
    return true;
  }
  return false;
}

async function handleRequest(req, res) {
  // Cabeçalhos de segurança e CORS em TODA resposta (inclusive erros e redirects).
  security.applySecurityHeaders(res);
  security.applyCors(req, res);

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);

    let requested;
    try {
      requested = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('URL inválida');
      return;
    }
    if (requested.includes('\0')) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('URL inválida');
      return;
    }

    const normalizedPath = requested.replace(/\/+$/, '').toLowerCase();
    if (CLEAN_ROUTES[normalizedPath]) requested = CLEAN_ROUTES[normalizedPath];

    const filePath = path.resolve(PUBLIC_DIR, `.${requested}`);
    const relativePath = path.relative(PUBLIC_DIR, filePath).replace(/\\/g, '/').toLowerCase();
    if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Acesso negado');
      return;
    }

    if (gateProtectedPage(req, res, relativePath)) return;
    return sendStatic(res, filePath, req);
  } catch (error) {
    if (res.headersSent) {
      res.end();
      return;
    }
    // Erros de entrada (HttpError) têm mensagem segura; qualquer outro vira 500 genérico,
    // sem stack nem detalhe interno (a causa vai para o log do servidor).
    if (error instanceof HttpError) {
      return send(res, error.status, { error: error.message }, {}, req);
    }
    console.error('[erro interno]', req.method, url.pathname, error?.code || '', error?.message || String(error));
    return send(res, STATUS.SERVER_ERROR, { error: 'Erro interno. Tente novamente em instantes.' }, {}, req);
  }
}

const server = http.createServer(handleRequest);

// Não existe superadmin com senha fixa no código, em nenhum ambiente: o Login Mestre só nasce
// quando SUPER_ADMIN_EMAIL e SUPER_ADMIN_PASSWORD vêm do ambiente.
function masterBootstrapAllowed(env = process.env) {
  return Boolean((env.SUPER_ADMIN_EMAIL || '').trim() && (env.SUPER_ADMIN_PASSWORD || '').trim());
}

async function start(port = PORT) {
  security.warnTrustProxyAusente();
  await db.initDb(); // sem SUPER_ADMIN_* ele só avisa e segue (sem superadmin)
  return server.listen(port, '0.0.0.0', () => {
    if (process.env.NODE_ENV !== 'test') {
      console.log(`FitGesty SaaS Multi-Tenant online em: http://0.0.0.0:${port}`);
    }
  });
}

if (require.main === module) start();
module.exports = { server, start, resetRateLimits, masterBootstrapAllowed };
