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
const SENHA_MIN = 8;

// Hash legado = texto puro ou SHA-256 sem sal (sem ':'). Só é aceito para o login migrá-lo para scrypt.
function isLegacyHash(stored) {
  return Boolean(stored) && !String(stored).trim().includes(':');
}

const SHA256_HEX = /^[0-9a-f]{64}$/i;
const scryptAsync = (senha, salt) => new Promise((resolve, reject) => {
  crypto.scrypt(senha, salt, 64, (err, key) => (err ? reject(err) : resolve(key)));
});

function hashPassword(password) {
  const cleanPass = String(password || '').trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(cleanPass, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

// Mesma saída de hashPassword, sem bloquear o event loop (~40 ms de scrypt por chamada).
async function hashPasswordAsync(password) {
  const cleanPass = String(password || '').trim();
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${(await scryptAsync(cleanPass, salt)).toString('hex')}`;
}

const digest = (v) => crypto.createHash('sha256').update(String(v)).digest();

// Ramo legado (sem ':'): SHA-256 sem sal OU texto puro. O hash armazenado NUNCA vale como senha
// (senão quem lê o hash entra na conta, e o upgrade regravaria o hash como se fosse a senha).
// Texto puro só vale quando o armazenado não tem cara de SHA-256 (64 hexadecimais).
function verifyLegacy(cleanPass, cleanStored) {
  if (SHA256_HEX.test(cleanStored)) {
    if (cleanPass.toLowerCase() === cleanStored.toLowerCase()) return false;
    return crypto.timingSafeEqual(digest(crypto.createHash('sha256').update(cleanPass).digest('hex')), digest(cleanStored.toLowerCase()));
  }
  return crypto.timingSafeEqual(digest(cleanPass), digest(cleanStored));
}

function parseScrypt(cleanStored) {
  const [salt, key] = cleanStored.split(':');
  if (!salt || !key || !/^[0-9a-f]+$/i.test(key)) return null;
  return { salt, keyBuffer: Buffer.from(key, 'hex') };
}

function verifyPassword(password, stored) {
  if (!stored) return false;
  const cleanPass = String(password || '').trim();
  const cleanStored = String(stored).trim();
  if (!cleanStored.includes(':')) return verifyLegacy(cleanPass, cleanStored);

  const parsed = parseScrypt(cleanStored);
  if (!parsed) return false;
  const derivedKey = crypto.scryptSync(cleanPass, parsed.salt, 64);
  if (parsed.keyBuffer.length !== derivedKey.length) return false;
  return crypto.timingSafeEqual(parsed.keyBuffer, derivedKey);
}

// Mesmas regras de verifyPassword, com scrypt assíncrono (caminho de login).
async function verifyPasswordAsync(password, stored) {
  if (!stored) return false;
  const cleanPass = String(password || '').trim();
  const cleanStored = String(stored).trim();
  if (!cleanStored.includes(':')) return verifyLegacy(cleanPass, cleanStored);

  const parsed = parseScrypt(cleanStored);
  if (!parsed) return false;
  const derivedKey = await scryptAsync(cleanPass, parsed.salt);
  if (parsed.keyBuffer.length !== derivedKey.length) return false;
  return crypto.timingSafeEqual(parsed.keyBuffer, derivedKey);
}

// Migração no primeiro login: regrava em scrypt um hash legado (texto puro/SHA-256) já validado.
// Só chame depois de verifyPassword ter aprovado a senha. Devolve true se regravou.
// Defesa extra: nunca regrava se a "senha" for o próprio valor armazenado.
async function upgradeLegacyPassword(user, password) {
  if (!user || !user.id || !isLegacyHash(user.passwordHash)) return false;
  if (String(password || '').trim().toLowerCase() === String(user.passwordHash).trim().toLowerCase()
    && SHA256_HEX.test(String(user.passwordHash).trim())) return false;
  await sbFetch('users', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(user.id)}`,
    body: { password_hash: await hashPasswordAsync(password) }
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

// Só o erro específico de tabela inexistente: PGRST205 (cache do esquema), 42P01 (undefined_table) ou a
// mensagem exata de relação ausente. "does not exist" solto NÃO vale: coluna ausente (42703), permissão,
// rede e 5xx têm de propagar, senão um DELETE falho viraria sucesso silencioso.
function isMissingTable(err) {
  if (!err) return false;
  if (err.code === 'PGRST205' || err.code === '42P01') return true;
  if (err.code) return false;
  return /^could not find the table\b/i.test(err.message || '') || /^relation "[^"]+" does not exist$/i.test(err.message || '');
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
  hashPasswordAsync,
  verifyPassword,
  verifyPasswordAsync,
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
