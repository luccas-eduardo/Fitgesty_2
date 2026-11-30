/*
  =============================================================================
  FitGesty — LGPD: exclusão completa e consentimento do dado de saúde
  - deleteMember / deleteAcademy: apagam também as biometrias (tabela "biometrias")
    e, ao remover os usuários, a coluna legada users.biometric_credential_id.
  - Campo "acessibilidade" (dado de saúde): texto preenchido só é aceito com o
    consentimento explícito (accessibilityConsent === true) e a prova (quando e por
    quem) é gravada em members.accessibility_consent_at / accessibility_consent_by.
  - Retenção: leads e pedidos de privacidade finalizados são apagados após 12 meses
    (scripts/purgar-retencao.js).
  =============================================================================
*/

const { sbFetch, sbFetchPaginado, isInvalidUuid, orFallback, erroValidacao } = require('./db-core');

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

// Campos de prova do consentimento (LGPD art. 8º §2º). Função pura.
// - texto de acessibilidade + consentimento === true: grava data ISO e id de quem gravou;
// - campo vazio (ou "nenhuma informada"): limpa as duas colunas;
// - texto sem consentimento: não grava nada ({}).
function montarCamposConsentimento(payload, quemId, agora = new Date()) {
  const body = payload && typeof payload === 'object' ? payload : {};
  if (!temAcessibilidade(body.accessibilityNeeds)) {
    return { accessibility_consent_at: null, accessibility_consent_by: null };
  }
  if (body.accessibilityConsent !== true) return {};
  const por = String(quemId == null ? '' : quemId).trim();
  if (!por) throw new Error('Registro de consentimento exige o id de quem gravou.');
  return { accessibility_consent_at: agora.toISOString(), accessibility_consent_by: por };
}

// DELETE tolerante a tabela ausente (migração ainda não rodada); outros erros propagam.
const apagarPorFiltro = (tabela, filtro) =>
  orFallback(sbFetch(tabela, { method: 'DELETE', query: filtro }), null);

const apagarBiometrias = (filtro) => apagarPorFiltro('biometrias', filtro);

async function apagarBiometriasDosUsuarios(usuarios) {
  for (const u of usuarios || []) await apagarBiometrias(`user_id=eq.${enc(u.id)}`);
}

async function deleteMember(id) {
  const usuarios = await sbFetch('users', { query: `member_id=eq.${enc(id)}` });
  await apagarBiometriasDosUsuarios(usuarios);
  await orFallback(sbFetch('treinos', { method: 'DELETE', query: `aluno_id=eq.${enc(id)}` }), null);
  await orFallback(sbFetch('acessos', { method: 'DELETE', query: `aluno_id=eq.${enc(id)}` }), null);
  await apagarPorFiltro('fichas_treino', `aluno_id=eq.${enc(id)}`);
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
      'treinos', 'acessos', 'leads_alunos', 'fichas_treino', 'tasks']) {
      await apaga(tabela);
    }
    await sbFetch('announcements', { method: 'DELETE', query: porAcademia });
    await sbFetch('academies', { method: 'DELETE', query: `id=eq.${enc(id)}` });
  } catch (err) {
    if (!isInvalidUuid(err)) throw err;
  }
  return { id };
}

// ── Retenção de 12 meses (leads e pedidos de privacidade finalizados) ─────
const STATUS_FINAIS = ['concluido', 'descartado'];
const MESES_RETENCAO = 12;

function limiteRetencao(agora = new Date(), meses = MESES_RETENCAO) {
  const d = new Date(agora.getTime());
  d.setUTCMonth(d.getUTCMonth() - meses);
  return d;
}

// Expirado = status final E criado_em estritamente anterior ao limite. Data ausente/inválida é preservada.
function selecionarExpirados(registros, agora = new Date(), meses = MESES_RETENCAO) {
  const limite = limiteRetencao(agora, meses).getTime();
  return (registros || []).filter((r) => {
    if (!r || !STATUS_FINAIS.includes(String(r.status))) return false;
    const t = Date.parse(r.criado_em);
    return Number.isFinite(t) && t < limite;
  });
}

function exigirConfiguracao(env = process.env) {
  if (env.FITGESTY_LOCAL_DB === '1') return;
  if (!env.SUPABASE_URL) throw new Error('Configure SUPABASE_URL antes de purgar.');
  if (!env.SUPABASE_KEY) throw new Error('Configure SUPABASE_KEY antes de purgar.');
}

async function purgarTabela(tabela, agora, executar) {
  const todos = await sbFetchPaginado(tabela, { query: 'select=id,status,criado_em&order=criado_em.asc,id.asc' });
  const expirados = selecionarExpirados(todos, agora);
  if (executar) {
    for (const r of expirados) {
      await sbFetch(tabela, { method: 'DELETE', query: `id=eq.${enc(r.id)}` });
    }
  }
  return expirados.length;
}

async function purgarRetencao({ executar = false, agora = new Date() } = {}) {
  const leads = await purgarTabela('leads_demonstracao', agora, executar);
  const pedidos = await purgarTabela('pedidos_privacidade', agora, executar);
  return { executado: Boolean(executar), leads, pedidos };
}

module.exports = {
  montarCamposConsentimento,
  apagarPorFiltro,
  limiteRetencao,
  selecionarExpirados,
  exigirConfiguracao,
  purgarRetencao,
  temAcessibilidade,
  exigirConsentimentoAcessibilidade,
  comConsentimentoAcessibilidade,
  deleteMember,
  deleteAcademy
};
