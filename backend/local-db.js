/*
  =============================================================================
  FitGesty — Banco Local Simulado (modo desenvolvimento, sem Supabase)
  Emula o subconjunto da API REST do Supabase (PostgREST) usado por db.js e
  persiste tudo em um único arquivo JSON. NÃO usar em produção.

  Formato do arquivo: { "<tabela>": [ {linha}, ... ], "__seq": { "<tabela>": N } }

  Operadores suportados: col=eq.v, col=ilike.v (curinga *), or=(c.op.v,...),
  order=col.desc,col2.asc, limit=N. select= é aceito e ignorado (devolve todas
  as colunas). Qualquer outro operador falha com erro claro, para nunca devolver
  um resultado errado em silêncio.
  =============================================================================
*/

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_PATH = path.join(__dirname, 'db.json');
const SEQ_KEY = '__seq';

function dbPath() {
  return process.env.FITGESTY_LOCAL_DB_PATH || DEFAULT_PATH;
}

// Erro com os mesmos campos que sbFetch expõe (status/code).
function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

// ── ARMAZENAMENTO (JSON em disco, escrita atômica) ────────────────────────
function readDb() {
  const file = dbPath();
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw err;
  }
  if (!text.trim()) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw httpError(500, `Banco local corrompido (${file}): ${err.message}. Apague o arquivo ou rode "npm run seed:local".`, 'LOCAL_DB_CORRUPT');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw httpError(500, `Banco local corrompido (${file}): a raiz deve ser um objeto.`, 'LOCAL_DB_CORRUPT');
  }
  return data;
}

function writeDb(data) {
  const file = dbPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

const clone = (v) => JSON.parse(JSON.stringify(v));

// ── PARSER DE QUERY (subconjunto PostgREST) ───────────────────────────────
function unsupported(op) {
  return httpError(400, `Operador PostgREST não suportado no banco local: "${op}". Implemente-o em backend/local-db.js.`, 'LOCAL_DB_UNSUPPORTED');
}

function ilikeToRegex(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\%_]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

// Devolve um predicado (row) => boolean para "op.valor" aplicado à coluna.
function buildCondition(col, opAndValue) {
  const dot = opAndValue.indexOf('.');
  const op = dot === -1 ? opAndValue : opAndValue.slice(0, dot);
  const raw = dot === -1 ? '' : opAndValue.slice(dot + 1);
  const value = decodeURIComponent(raw);

  if (op === 'eq') {
    return (row) => row[col] != null && String(row[col]) === value;
  }
  if (op === 'ilike') {
    const re = ilikeToRegex(value);
    return (row) => row[col] != null && re.test(String(row[col]));
  }
  throw unsupported(op);
}

function parseOr(value) {
  if (!value.startsWith('(') || !value.endsWith(')')) {
    throw httpError(400, `Filtro "or" inválido no banco local: ${value}`, 'LOCAL_DB_BAD_QUERY');
  }
  // As vírgulas dos valores vêm codificadas (%2C), então o split cru é seguro.
  const conds = value.slice(1, -1).split(',').filter(Boolean).map((part) => {
    const i = part.indexOf('.');
    if (i === -1) throw httpError(400, `Condição inválida em "or": ${part}`, 'LOCAL_DB_BAD_QUERY');
    return buildCondition(decodeURIComponent(part.slice(0, i)), part.slice(i + 1));
  });
  return (row) => conds.some((c) => c(row));
}

function parseQuery(query) {
  const predicates = [];
  const order = [];
  let limit = null;

  for (const part of String(query || '').split('&').filter(Boolean)) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = decodeURIComponent(part.slice(0, eqIdx));
    const value = part.slice(eqIdx + 1);

    if (key === 'select') continue;
    if (key === 'limit') {
      limit = Math.max(0, parseInt(value, 10) || 0);
    } else if (key === 'order') {
      for (const item of value.split(',').filter(Boolean)) {
        const [col, dir = 'asc'] = decodeURIComponent(item).split('.');
        order.push({ col, desc: dir === 'desc' });
      }
    } else if (key === 'or') {
      predicates.push(parseOr(value));
    } else {
      predicates.push(buildCondition(key, value));
    }
  }
  return { predicates, order, limit };
}

// ── ORDENAÇÃO (nulos primeiro no desc e por último no asc, como o Postgres) ─
function compareValues(a, b, desc) {
  if (a == null && b == null) return 0;
  if (a == null) return desc ? -1 : 1;
  if (b == null) return desc ? 1 : -1;
  if (a === b) return 0;
  const cmp = a < b ? -1 : 1;
  return desc ? -cmp : cmp;
}

function sortRows(rows, order) {
  if (!order.length) return rows;
  return rows.sort((x, y) => {
    for (const { col, desc } of order) {
      const c = compareValues(x[col], y[col], desc);
      if (c !== 0) return c;
    }
    return 0;
  });
}

// ── ESCRITA ───────────────────────────────────────────────────────────────
function nextId(db, table, rows) {
  const seq = db[SEQ_KEY] || (db[SEQ_KEY] = {});
  const maxExistente = rows.reduce((m, r) => (typeof r.id === 'number' && r.id > m ? r.id : m), 0);
  seq[table] = Math.max(Number(seq[table]) || 0, maxExistente) + 1;
  return seq[table];
}

function insertRows(db, table, body) {
  const items = Array.isArray(body) ? body : [body];
  if (!items.length || items.some((i) => !i || typeof i !== 'object' || Array.isArray(i))) {
    throw httpError(400, 'Corpo inválido: informe um objeto ou um array de objetos.', 'PGRST102');
  }
  const rows = db[table] || (db[table] = []);
  const criadas = [];
  for (const item of items) {
    const row = clone(item);
    if (row.id == null) {
      row.id = nextId(db, table, rows);
    } else if (rows.some((r) => String(r.id) === String(row.id))) {
      throw httpError(409, `duplicate key value violates unique constraint on "${table}" (id=${row.id})`, '23505');
    }
    rows.push(row);
    criadas.push(row);
  }
  return criadas;
}

// ── API PÚBLICA: mesma assinatura/semântica de sbFetch ─────────────────────
async function localFetch(table, { method = 'GET', query = '', body = null, single = false } = {}) {
  const verbo = String(method).toUpperCase();
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(verbo)) {
    throw httpError(405, `Método não suportado no banco local: ${method}`, 'LOCAL_DB_BAD_METHOD');
  }

  const db = readDb();
  let result;

  if (verbo === 'POST') {
    result = insertRows(db, table, body);
    writeDb(db);
  } else {
    const { predicates, order, limit } = parseQuery(query);
    const todas = db[table] || [];
    const casam = todas.filter((row) => predicates.every((p) => p(row)));

    if (verbo === 'GET') {
      result = sortRows(casam, order);
      if (limit != null) result = result.slice(0, limit);
    } else if (verbo === 'PATCH') {
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Corpo inválido: informe um objeto com os campos a atualizar.', 'PGRST102');
      }
      casam.forEach((row) => Object.assign(row, clone(body)));
      result = casam;
      if (casam.length) writeDb(db);
    } else {
      db[table] = todas.filter((row) => !casam.includes(row));
      result = casam;
      if (casam.length) writeDb(db);
    }
  }

  result = clone(result);
  // PostgREST (Accept: ...object+json) responde 406 se não houver exatamente 1 linha; sbFetch converte em null.
  if (single) return result.length === 1 ? result[0] : null;
  return result;
}

module.exports = { localFetch, dbPath };
