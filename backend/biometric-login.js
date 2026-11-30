'use strict';

/*
  Montagem de allowCredentials do login biométrico (anti-oráculo de existência, LGPD).
  A lista tem SEMPRE o mesmo número de entradas (o teto de credenciais por aluno): as credenciais
  reais são completadas com ids sintéticos determinísticos (HMAC do e-mail + índice) e a ordem é
  embaralhada de forma determinística por e-mail, então a posição não revela qual é real.
  Cada id sintético tem o tamanho das credenciais reais do mesmo usuário (em rodízio) ou 32 bytes
  quando não há nenhuma. Risco residual (ADR-015): quem não tem passkey pode ter ids de tamanho
  diferente das credenciais reais de outros usuários, o que permite enumeração por tamanho.
*/

const crypto = require('node:crypto');
const auth = require('./auth');
const biometriaStore = require('./biometria-store');

const TAMANHO_PADRAO = 32;

function chaveDecoy() {
  return crypto.createHmac('sha256', String(auth.JWT_SECRET)).update('fitgesty:webauthn:allow-decoy:v1').digest();
}

// Expande HMAC(chave, email|indice) até `tamanho` bytes (contador em blocos de 32 bytes).
function bytesDecoy(chave, cleanEmail, indice, tamanho) {
  const blocos = [];
  for (let n = 0; blocos.length * 32 < tamanho; n++) {
    blocos.push(crypto.createHmac('sha256', chave).update(`${cleanEmail}|${indice}|${n}`).digest());
  }
  return Buffer.concat(blocos).subarray(0, tamanho);
}

function tamanhoDe(credentialId) {
  const n = Buffer.from(String(credentialId), 'base64url').length;
  return n > 0 ? n : TAMANHO_PADRAO;
}

function montarAllowCredentials(cleanEmail, credenciais) {
  const chave = chaveDecoy();
  const ids = credenciais.map(c => c.credentialId);
  const teto = Math.max(biometriaStore.MAX_CREDENCIAIS_POR_USUARIO, ids.length);
  const tamanhos = ids.length ? ids.map(tamanhoDe) : [TAMANHO_PADRAO];
  for (let i = 0; ids.length < teto; i++) {
    ids.push(bytesDecoy(chave, cleanEmail, i, tamanhos[i % tamanhos.length]).toString('base64url'));
  }
  const ordem = (id) => crypto.createHmac('sha256', chave).update(`ord|${cleanEmail}|${id}`).digest('hex');
  return ids
    .map(id => ({ id, k: ordem(id) }))
    .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0))
    .map(({ id }) => ({ type: 'public-key', id }));
}

module.exports = { montarAllowCredentials, TAMANHO_PADRAO };
