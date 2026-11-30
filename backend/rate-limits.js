/*
  =============================================================================
  FitGesty — Instâncias de rate limiting do servidor (em memória, por processo)
  Login: falhas por IP+e-mail (5 / 15 min), teto de falhas por IP (30 / 15 min) e teto de falhas por
  CONTA somando todos os IPs (20 / 15 min), que cobre o ataque distribuído contra uma conta só.
  Leads públicos: 10 requisições / 10 min por IP.
  =============================================================================
*/

const { createRateLimiter } = require('./security');

const LOGIN_MAX_FAILS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_IP_MAX_FAILS = 30;
const LOGIN_ACCOUNT_MAX_FAILS = 20;
const LEADS_MAX = 10;
const LEADS_WINDOW_MS = 10 * 60 * 1000;

const loginLimiter = createRateLimiter({ max: LOGIN_MAX_FAILS, windowMs: LOGIN_WINDOW_MS });
const loginIpLimiter = createRateLimiter({ max: LOGIN_IP_MAX_FAILS, windowMs: LOGIN_WINDOW_MS });
// Chave = e-mail normalizado, independente do IP. Teto próprio de memória (maxKeys padrão).
const loginAccountLimiter = createRateLimiter({ max: LOGIN_ACCOUNT_MAX_FAILS, windowMs: LOGIN_WINDOW_MS });
const leadsLimiter = createRateLimiter({ max: LEADS_MAX, windowMs: LEADS_WINDOW_MS });
const captacaoLimiter = createRateLimiter({ max: LEADS_MAX, windowMs: LEADS_WINDOW_MS });
const captacaoBuscaLimiter = createRateLimiter({ max: 60, windowMs: 60 * 1000 });
const privacidadeLimiter = createRateLimiter({ max: 5, windowMs: 10 * 60 * 1000 });
const webauthnLoginLimiter = createRateLimiter({ max: LOGIN_MAX_FAILS, windowMs: LOGIN_WINDOW_MS });
const webauthnLoginIpLimiter = createRateLimiter({ max: LOGIN_IP_MAX_FAILS, windowMs: LOGIN_WINDOW_MS });
const webauthnOptionsIpLimiter = createRateLimiter({ max: 30, windowMs: LOGIN_WINDOW_MS });
const webauthnRegisterLimiter = createRateLimiter({ max: 10, windowMs: 15 * 60 * 1000 });

// Usado pelos testes para começar cada cenário com os contadores zerados.
function resetRateLimits() {
  loginLimiter.reset();
  loginIpLimiter.reset();
  loginAccountLimiter.reset();
  leadsLimiter.reset();
  captacaoLimiter.reset();
  captacaoBuscaLimiter.reset();
  privacidadeLimiter.reset();
  webauthnLoginLimiter.reset();
  webauthnLoginIpLimiter.reset();
  webauthnOptionsIpLimiter.reset();
  webauthnRegisterLimiter.reset();
}

module.exports = {
  loginLimiter,
  loginIpLimiter,
  loginAccountLimiter,
  leadsLimiter,
  captacaoLimiter,
  captacaoBuscaLimiter,
  privacidadeLimiter,
  webauthnLoginLimiter,
  webauthnLoginIpLimiter,
  webauthnOptionsIpLimiter,
  webauthnRegisterLimiter,
  resetRateLimits,
  LOGIN_MAX_FAILS,
  LOGIN_ACCOUNT_MAX_FAILS,
  LEADS_MAX
};
