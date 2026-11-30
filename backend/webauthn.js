/*
  =============================================================================
  FitGesty — Núcleo criptográfico WebAuthn (módulo puro, zero dependências)
  Usa apenas node:crypto. Valida clientDataJSON, authenticatorData, chaves
  públicas SPKI (-7 ES256 e -257 RS256) e assinaturas FIDO2/WebAuthn.
  =============================================================================
*/

const crypto = require('node:crypto');

const ALGS = { ES256: -7, RS256: -257 };
const VALID_ALGS = new Set([ALGS.ES256, ALGS.RS256]);
const MIN_AUTH_DATA_BYTES = 37;
const ATTESTED_HEADER_BYTES = 55; // 37 + 16 (AAGUID) + 2 (credentialIdLength)

function base64urlToBuffer(b64u) {
  if (typeof b64u !== 'string' || !b64u.length) {
    throw new Error('Valor base64url ausente ou inválido.');
  }
  if (!/^[A-Za-z0-9_-]+=*$/.test(b64u)) {
    throw new Error('Caracteres inválidos em base64url.');
  }
  const clean = b64u.replace(/=+$/, '');
  return Buffer.from(clean, 'base64url');
}

function bufferToBase64url(buf) {
  if (Buffer.isBuffer(buf)) return buf.toString('base64url');
  if (buf instanceof Uint8Array || ArrayBuffer.isView(buf)) {
    return Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).toString('base64url');
  }
  if (buf instanceof ArrayBuffer) return Buffer.from(buf).toString('base64url');
  throw new Error('Buffer inválido para base64url.');
}

function toBuffer(val) {
  if (Buffer.isBuffer(val)) return val;
  if (val instanceof Uint8Array || ArrayBuffer.isView(val)) {
    return Buffer.from(val.buffer, val.byteOffset, val.byteLength);
  }
  if (val instanceof ArrayBuffer) return Buffer.from(val);
  if (typeof val === 'string') return base64urlToBuffer(val);
  throw new Error('Formato de dado binário inválido.');
}

function constantTimeEqualStr(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Configura RP ID e origens esperadas (nunca deriva do header Host).
function resolveWebAuthnConfig(env = process.env) {
  const isProd = env.NODE_ENV === 'production';
  const rpId = String(env.WEBAUTHN_RP_ID || '').trim();
  const origins = String(env.WEBAUTHN_ORIGIN || '')
    .split(',')
    .map(o => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (isProd) {
    if (!rpId || !origins.length) {
      return { configured: false, isProd: true, rpId: null, origins: [], allowAnyLocalhost: false };
    }
    return { configured: true, isProd: true, rpId, origins, allowAnyLocalhost: false };
  }

  if (rpId && origins.length) {
    return { configured: true, isProd: false, rpId, origins, allowAnyLocalhost: false };
  }
  if (rpId && !origins.length) {
    return { configured: true, isProd: false, rpId, origins: [], allowAnyLocalhost: rpId === 'localhost' };
  }
  if (!rpId && origins.length) {
    return { configured: true, isProd: false, rpId: 'localhost', origins, allowAnyLocalhost: false };
  }
  return { configured: true, isProd: false, rpId: 'localhost', origins: [], allowAnyLocalhost: true };
}

function isLocalhostHttpOrigin(origin) {
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && u.hostname === 'localhost' && u.origin === origin;
  } catch {
    return false;
  }
}

function isOriginAllowed(origin, origens) {
  if (typeof origin !== 'string' || !origin) return false;
  if (typeof origens === 'function') return Boolean(origens(origin));
  if (Array.isArray(origens)) {
    return origens.map(o => String(o).trim().replace(/\/+$/, '')).includes(origin);
  }
  if (origens && typeof origens === 'object') {
    const lista = Array.isArray(origens.origins) ? origens.origins : [];
    if (lista.includes(origin)) return true;
    if (origens.allowAnyLocalhost && isLocalhostHttpOrigin(origin)) return true;
    return false;
  }
  return false;
}

function parseAuthenticatorData(raw) {
  let buf;
  try {
    buf = Buffer.isBuffer(raw) ? raw : (raw instanceof Uint8Array ? Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength) : null);
  } catch {
    buf = null;
  }
  if (!buf) throw new Error('authenticatorData deve ser Buffer ou Uint8Array.');
  if (buf.length < MIN_AUTH_DATA_BYTES) {
    throw new Error('authenticatorData truncado (menor que 37 bytes).');
  }

  const rpIdHash = buf.subarray(0, 32);
  const flagsByte = buf[32];
  const flags = {
    up: Boolean(flagsByte & 0x01),
    uv: Boolean(flagsByte & 0x04),
    at: Boolean(flagsByte & 0x40),
    ed: Boolean(flagsByte & 0x80)
  };
  const signCount = buf.readUInt32BE(33);

  const parsed = { rpIdHash, flags, signCount };
  if (flags.at) {
    if (buf.length < ATTESTED_HEADER_BYTES) {
      throw new Error('authenticatorData truncado na seção de credencial.');
    }
    const credIdLen = buf.readUInt16BE(53);
    if (credIdLen === 0 || ATTESTED_HEADER_BYTES + credIdLen > buf.length) {
      throw new Error('authenticatorData truncado no credentialId.');
    }
    parsed.credentialId = buf.subarray(ATTESTED_HEADER_BYTES, ATTESTED_HEADER_BYTES + credIdLen);
  }
  return parsed;
}

function decodeClientDataBuffer(clientDataJSON) {
  if (Buffer.isBuffer(clientDataJSON)) return clientDataJSON;
  if (clientDataJSON instanceof Uint8Array) {
    return Buffer.from(clientDataJSON.buffer, clientDataJSON.byteOffset, clientDataJSON.byteLength);
  }
  if (typeof clientDataJSON === 'string') {
    if (clientDataJSON.trim().startsWith('{')) return Buffer.from(clientDataJSON, 'utf8');
    return base64urlToBuffer(clientDataJSON);
  }
  throw new Error('clientDataJSON inválido.');
}

function verificarClientData(clientDataJSON, { tipo, desafio, origens }) {
  let buf;
  let data;
  try {
    buf = decodeClientDataBuffer(clientDataJSON);
    data = JSON.parse(buf.toString('utf8'));
  } catch {
    return { ok: false, motivo: 'clientDataJSON malformado' };
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, motivo: 'clientDataJSON inválido' };
  }
  if (data.type !== tipo) {
    return { ok: false, motivo: 'tipo do clientDataJSON divergente' };
  }
  if (typeof data.challenge !== 'string' || typeof desafio !== 'string' || !constantTimeEqualStr(data.challenge, desafio)) {
    return { ok: false, motivo: 'desafio divergente' };
  }
  if (data.crossOrigin === true) {
    return { ok: false, motivo: 'crossOrigin não permitido' };
  }
  if (!isOriginAllowed(data.origin, origens)) {
    return { ok: false, motivo: 'origem não autorizada' };
  }
  return { ok: true, clientData: data, rawBuffer: buf };
}

function parsePublicKey(spki, alg) {
  const numAlg = Number(alg);
  if (!VALID_ALGS.has(numAlg)) return null;
  let keyBuf;
  try {
    keyBuf = toBuffer(spki);
    if (!keyBuf.length) return null;
    const keyObj = crypto.createPublicKey({ key: keyBuf, format: 'der', type: 'spki' });
    if (numAlg === ALGS.ES256) {
      if (keyObj.asymmetricKeyType !== 'ec') return null;
      if (keyObj.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return null;
      return keyObj;
    }
    if (numAlg === ALGS.RS256) {
      if (keyObj.asymmetricKeyType !== 'rsa') return null;
      if ((keyObj.asymmetricKeyDetails?.modulusLength || 0) < 2048) return null;
      return keyObj;
    }
    return null;
  } catch {
    return null;
  }
}

function chavePublicaValida(spki, alg) {
  return parsePublicKey(spki, alg) !== null;
}

function verificarAssinatura({ publicKeySpki, alg, authenticatorData, clientDataJSON, signature }) {
  const numAlg = Number(alg);
  const keyObj = parsePublicKey(publicKeySpki, numAlg);
  if (!keyObj) return false;

  try {
    const authBuf = toBuffer(authenticatorData);
    const clientBuf = decodeClientDataBuffer(clientDataJSON);
    const sigBuf = toBuffer(signature);
    if (!authBuf.length || !clientBuf.length || !sigBuf.length) return false;

    const clientHash = crypto.createHash('sha256').update(clientBuf).digest();
    const signedData = Buffer.concat([authBuf, clientHash]);

    if (numAlg === ALGS.RS256) {
      return crypto.verify(
        'sha256',
        signedData,
        { key: keyObj, padding: crypto.constants.RSA_PKCS1_PADDING },
        sigBuf
      );
    }
    // ES256: assinatura em ASN.1 DER (padrão WebAuthn e padrão do crypto.verify para EC)
    return crypto.verify('sha256', signedData, keyObj, sigBuf);
  } catch {
    return false;
  }
}

function rpIdHashMatches(rpIdHash, rpId) {
  if (!Buffer.isBuffer(rpIdHash) || rpIdHash.length !== 32 || !rpId) return false;
  const expected = crypto.createHash('sha256').update(String(rpId)).digest();
  return crypto.timingSafeEqual(rpIdHash, expected);
}

module.exports = {
  ALGS,
  base64urlToBuffer,
  bufferToBase64url,
  resolveWebAuthnConfig,
  isOriginAllowed,
  parseAuthenticatorData,
  verificarClientData,
  chavePublicaValida,
  verificarAssinatura,
  rpIdHashMatches
};
