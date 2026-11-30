/*
  Núcleo da camada de persistência: cliente REST do Supabase (ou banco local),
  hash de senha, detecção de erros do PostgREST e helpers compartilhados.
  Não depende de nenhum outro módulo db-*.
*/

const crypto = require('node:crypto');

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_KEY = process.env.SUPABASE_KEY || '';

// Modo desenvolvimento sem Supabase: emula a API REST em backend/db.json (ver local-db.js).
const LOCAL_DB = process.env.FITGESTY_LOCAL_DB === '1';
const localFetch = LOCAL_DB ? require('./local-db').localFetch : null;

// Senha mínima única (aluno, admin e superadmin).
const SENHA_MIN = 6;

// Hash legado = texto puro ou SHA-256 sem sal (sem ':'). Só é aceito para o login migrá-lo para scrypt.
function isLegacyHash(stored) {
  return Boolean(stored) && !String(stored).trim().includes(':');
}

function hashPassword(password) {
  const cleanPass = String(password || '').trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(cleanPass, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored) return false;
  const cleanPass = String(password || '').trim();
  const cleanStored = String(stored).trim();

  if (!cleanStored.includes(':')) {
    const sha256 = crypto.createHash('sha256').update(cleanPass).digest('hex');
    return cleanPass === cleanStored || sha256 === cleanStored;
  }

  const [salt, key] = cleanStored.split(':');
  const keyBuffer = Buffer.from(key, 'hex');
  const derivedKey = crypto.scryptSync(cleanPass, salt, 64);
  if (keyBuffer.length !== derivedKey.length) return false;
  return crypto.timingSafeEqual(keyBuffer, derivedKey);
}

// Migração no primeiro login: regrava em scrypt um hash legado (texto puro/SHA-256) já validado.
// Só chame depois de verifyPassword ter aprovado a senha. Devolve true se regravou.
async function upgradeLegacyPassword(user, password) {
  if (!user || !user.id || !isLegacyHash(user.passwordHash)) return false;
  await sbFetch('users', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(user.id)}`,
    body: { password_hash: hashPassword(password) }
  });
  return true;
}

async function sbFetch(table, { method = 'GET', query = '', body = null, single = false } = {}) {
  if (LOCAL_DB) return localFetch(table, { method, query, body, single });
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error('Variáveis SUPABASE_URL e SUPABASE_KEY não configuradas.');
  }

  const url = `${SUPABASE_URL}/rest/v1/${table}${query ? `?${query}` : ''}`;
  const headers = {
    'apikey': SUPABASE_KEY,
    'Authorization': `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json',
    'Prefer': 'return=representation'
  };
  if (single) headers['Accept'] = 'application/vnd.pgrst.object+json';

  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : null
  });

  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }

  if (!res.ok) {
    if (single && res.status === 406) return null;
    const msg = data?.message || data?.details || `Erro Supabase HTTP ${res.status}`;
    const err = new Error(msg);
    err.code = data?.code;
    err.status = res.status;
    throw err;
  }

  return data;
}

function isMissingTable(err) {
  return err && (err.code === 'PGRST205' || err.code === '42P01' || /could not find the table|does not exist/i.test(err.message || ''));
}

function isInvalidUuid(err) {
  return Boolean(err && (err.code === '22P02' || /invalid input syntax for type uuid/i.test(err.message || '')));
}

function colAusente(err, col) {
  return Boolean(err && (err.code === 'PGRST204' || new RegExp(`'${col}' column`, 'i').test(err.message || '')));
}

async function orFallback(promise, fallback) {
  try { return await promise; } catch (err) { if (isMissingTable(err)) return fallback; throw err; }
}

const erroValidacao = (msg) => Object.assign(new Error(msg), { validation: true });

function tabelaAusente(nome) {
  return Object.assign(
    new Error(`Tabela ${nome} ainda não criada no Supabase. Rode a migração SQL correspondente.`),
    { statusCode: 503, expose: true }
  );
}

// Fuso da academia (horários e "dia" do treino). Troque com a variável APP_TZ no Render.
const TZ_APP = process.env.APP_TZ || 'America/Sao_Paulo';
const JANELA_PRESENCA_MS = 3 * 60 * 60 * 1000;

// Formatador criado uma vez: criar Intl por chamada custa ~95 µs cada.
const FMT_DIA_LOCAL = new Intl.DateTimeFormat('en-CA', { timeZone: TZ_APP });

function diaLocal(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Invalid Date'; // mesma saída do toLocaleDateString
  return FMT_DIA_LOCAL.format(d);
}

// O PostgREST corta respostas em ~1000 linhas sem erro (max-rows). Busca página a página
// (limit+offset) até a página vir menor que o tamanho pedido ou o teto de páginas.
// Custo: 1 requisição por 1000 linhas (ex.: 3500 alunos = 4 idas). Teto: maxPaginas*pageSize linhas.
// O banco local (LOCAL_DB) não tem offset e não trunca: uma única consulta.
async function sbFetchPaginado(table, { query = '', pageSize = 1000, maxPaginas = 100 } = {}) {
  if (LOCAL_DB) return (await sbFetch(table, { query })) || [];
  const todas = [];
  for (let pagina = 0; pagina < maxPaginas; pagina++) {
    const q = `${query}${query ? '&' : ''}limit=${pageSize}&offset=${pagina * pageSize}`;
    const rows = (await sbFetch(table, { query: q })) || [];
    for (const r of rows) todas.push(r);
    if (rows.length < pageSize) break;
  }
  return todas;
}

module.exports = {
  SUPABASE_URL,
  SUPABASE_KEY,
  LOCAL_DB,
  TZ_APP,
  JANELA_PRESENCA_MS,
  SENHA_MIN,
  isLegacyHash,
  upgradeLegacyPassword,
  hashPassword,
  verifyPassword,
  sbFetch,
  sbFetchPaginado,
  isMissingTable,
  isInvalidUuid,
  colAusente,
  orFallback,
  erroValidacao,
  tabelaAusente,
  diaLocal
};
