/*
  =============================================================================
  FitGesty — Repositório da tabela "biometrias" (WebAuthn)
  Funciona no Supabase e no banco local (FITGESTY_LOCAL_DB=1).
  Credenciais antigas sem public_key são ignoradas para autenticação.
  =============================================================================
*/

const { sbFetch, orFallback } = require('./db');

const MAX_CREDENCIAIS_POR_USUARIO = 5;
const ALGS_SUPORTADOS = new Set([-7, -257]);

function isInvalidUuid(err) {
  return Boolean(err && (err.code === '22P02' || /invalid input syntax for type uuid/i.test(err.message || '')));
}

function mapCredencial(row) {
  if (!row) return null;
  return {
    id: row.id != null ? String(row.id) : null,
    credentialId: row.credential_id,
    userId: row.user_id != null ? String(row.user_id) : null,
    academyId: row.academy_id != null ? String(row.academy_id) : null,
    label: row.label || '',
    publicKey: row.public_key || null,
    alg: row.alg != null ? Number(row.alg) : null,
    signCount: Number(row.sign_count || 0),
    userHandle: row.user_handle || null,
    createdAt: row.created_at || null,
    lastUsedAt: row.last_used_at || null
  };
}

function credencialAtiva(cred) {
  return Boolean(cred && cred.publicKey && ALGS_SUPORTADOS.has(cred.alg));
}

async function listarPorUsuario(userId) {
  const rows = await orFallback(
    sbFetch('biometrias', {
      query: `user_id=eq.${encodeURIComponent(String(userId))}&order=created_at.desc`
    }),
    []
  );
  return (rows || []).map(mapCredencial);
}

async function listarAtivasPorUsuario(userId) {
  const todas = await listarPorUsuario(userId);
  return todas.filter(credencialAtiva);
}

async function buscarPorCredentialId(credentialId) {
  if (!credentialId) return null;
  const row = await orFallback(
    sbFetch('biometrias', {
      query: `credential_id=eq.${encodeURIComponent(String(credentialId))}&limit=1`,
      single: true
    }),
    null
  );
  return mapCredencial(row);
}

async function registrarCredencial({
  credentialId,
  userId,
  academyId = null,
  label = '',
  publicKey,
  alg,
  signCount = 0,
  userHandle = null
}) {
  const existente = await buscarPorCredentialId(credentialId);
  if (existente) {
    if (String(existente.userId) !== String(userId)) {
      throw Object.assign(new Error('Esta biometria já está vinculada a outro usuário.'), { validation: true, status: 409 });
    }
    if (credencialAtiva(existente)) {
      throw Object.assign(new Error('Esta biometria já está cadastrada neste aparelho.'), { validation: true, status: 409 });
    }
  }

  const ativas = await listarAtivasPorUsuario(userId);
  if (ativas.length >= MAX_CREDENCIAIS_POR_USUARIO) {
    throw Object.assign(
      new Error('Limite de 5 aparelhos atingido. Remova um aparelho antes de cadastrar outro.'),
      { limitReached: true, status: 409 }
    );
  }

  const payload = {
    credential_id: String(credentialId),
    user_id: String(userId),
    academy_id: academyId ? String(academyId) : null,
    label: String(label || 'Aparelho').slice(0, 80),
    public_key: String(publicKey),
    alg: Number(alg),
    sign_count: Math.max(0, Number(signCount) || 0),
    user_handle: userHandle ? String(userHandle) : null,
    last_used_at: null
  };

  if (existente) {
    const updated = await sbFetch('biometrias', {
      method: 'PATCH',
      query: `credential_id=eq.${encodeURIComponent(String(credentialId))}&user_id=eq.${encodeURIComponent(String(userId))}`,
      single: true,
      body: payload
    });
    return mapCredencial(updated);
  }

  const created = await sbFetch('biometrias', {
    method: 'POST',
    single: true,
    body: {
      ...payload,
      created_at: new Date().toISOString()
    }
  });
  return mapCredencial(created);
}

async function atualizarUso(credentialId, signCount) {
  const updated = await sbFetch('biometrias', {
    method: 'PATCH',
    query: `credential_id=eq.${encodeURIComponent(String(credentialId))}`,
    single: true,
    body: {
      sign_count: Math.max(0, Number(signCount) || 0),
      last_used_at: new Date().toISOString()
    }
  });
  return mapCredencial(updated);
}

async function removerPorIdEUsuario(id, userId) {
  if (!id || !userId) return false;
  try {
    const removidas = await orFallback(
      sbFetch('biometrias', {
        method: 'DELETE',
        query: `id=eq.${encodeURIComponent(String(id))}&user_id=eq.${encodeURIComponent(String(userId))}`
      }),
      []
    );
    return Array.isArray(removidas) && removidas.length > 0;
  } catch (err) {
    if (isInvalidUuid(err)) return false;
    throw err;
  }
}

module.exports = {
  MAX_CREDENCIAIS_POR_USUARIO,
  credencialAtiva,
  listarPorUsuario,
  listarAtivasPorUsuario,
  buscarPorCredentialId,
  registrarCredencial,
  atualizarUso,
  removerPorIdEUsuario
};
