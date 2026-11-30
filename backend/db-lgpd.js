/*
  =============================================================================
  FitGesty — LGPD: exclusão completa e consentimento do dado de saúde
  - deleteMember / deleteAcademy: apagam também as biometrias (tabela "biometrias")
    e, ao remover os usuários, a coluna legada users.biometric_credential_id.
  - Campo "acessibilidade" (dado de saúde): texto preenchido só é aceito com o
    consentimento explícito (accessibilityConsent === true). Não há coluna para
    guardar o consentimento; ele é exigido no momento da gravação.
  =============================================================================
*/

const { sbFetch, isInvalidUuid, orFallback, erroValidacao } = require('./db-core');

const enc = encodeURIComponent;
const SEM_ACESSIBILIDADE = 'nenhuma informada';
const MSG_CONSENTIMENTO =
  'Para registrar a acessibilidade é preciso autorizar o uso desta informação para adaptar o treino (consentimento).';

// "Nenhuma informada" é o valor padrão gravado quando o campo fica vazio.
function temAcessibilidade(valor) {
  const t = String(valor == null ? '' : valor).trim();
  return t !== '' && t.toLowerCase() !== SEM_ACESSIBILIDADE;
}

// Lança erro de validação (400) quando há texto de acessibilidade sem o consentimento.
function exigirConsentimentoAcessibilidade(valor, consentimento) {
  if (temAcessibilidade(valor) && consentimento !== true) throw erroValidacao(MSG_CONSENTIMENTO);
}

// Envolve updatePerfilAluno (portal do aluno) para exigir o consentimento antes de gravar.
function comConsentimentoAcessibilidade(updatePerfilAluno) {
  return async function updatePerfilAlunoComConsentimento(academyId, memberId, payload) {
    const body = payload && typeof payload === 'object' ? payload : {};
    exigirConsentimentoAcessibilidade(body.accessibilityNeeds, body.accessibilityConsent);
    return updatePerfilAluno(academyId, memberId, payload);
  };
}

const apagarBiometrias = (filtro) =>
  orFallback(sbFetch('biometrias', { method: 'DELETE', query: filtro }), null);

async function apagarBiometriasDosUsuarios(usuarios) {
  for (const u of usuarios || []) await apagarBiometrias(`user_id=eq.${enc(u.id)}`);
}

async function deleteMember(id) {
  const usuarios = await sbFetch('users', { query: `member_id=eq.${enc(id)}` });
  await apagarBiometriasDosUsuarios(usuarios);
  await orFallback(sbFetch('treinos', { method: 'DELETE', query: `aluno_id=eq.${enc(id)}` }), null);
  await orFallback(sbFetch('acessos', { method: 'DELETE', query: `aluno_id=eq.${enc(id)}` }), null);
  await sbFetch('users', { method: 'DELETE', query: `member_id=eq.${enc(id)}` });
  await sbFetch('members', { method: 'DELETE', query: `id=eq.${enc(id)}` });
  return { id };
}

async function deleteAcademy(id) {
  const porAcademia = `academy_id=eq.${enc(id)}`;
  const apaga = (tabela) => orFallback(sbFetch(tabela, { method: 'DELETE', query: porAcademia }), null);
  try {
    const usuarios = await sbFetch('users', { query: porAcademia });
    await apagarBiometrias(porAcademia);
    await apagarBiometriasDosUsuarios(usuarios);
    await sbFetch('users', { method: 'DELETE', query: porAcademia });
    await sbFetch('members', { method: 'DELETE', query: porAcademia });
    for (const tabela of ['despesas', 'equipamentos', 'reservas_equipamentos', 'financeiro_config',
      'treinos', 'acessos', 'leads_alunos']) {
      await apaga(tabela);
    }
    await sbFetch('announcements', { method: 'DELETE', query: porAcademia });
    await sbFetch('academies', { method: 'DELETE', query: `id=eq.${enc(id)}` });
  } catch (err) {
    if (!isInvalidUuid(err)) throw err;
  }
  return { id };
}

module.exports = {
  temAcessibilidade,
  exigirConsentimentoAcessibilidade,
  comConsentimentoAcessibilidade,
  deleteMember,
  deleteAcademy
};
