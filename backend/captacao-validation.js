/*
  =============================================================================
  FitGesty — Validação estrita do funil público de captação de alunos (Onda 3C)
  Valida no servidor (nunca confia no front) e devolve texto cru normalizado.
  =============================================================================
*/

const { MODALIDADES } = require('./leads-validation');

const PERIODOS_CONTATO = ['Manhã', 'Tarde', 'Noite'];
// 'aguardando_retorno' (ADR-014): lead que não virou cliente; guardado por até 12 meses.
const LEAD_STATUSES = ['novo', 'em_contato', 'aguardando_retorno', 'matriculado', 'descartado'];
const UFS_VALIDAS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'
];

const LIMITES = {
  nomeMin: 2,
  nomeMax: 120,
  whatsappRawMax: 30,
  emailMax: 160,
  cidadeMin: 2,
  cidadeMax: 80,
  academiaIdMax: 80,
  observacaoMax: 500,
  origemUrlMax: 500,
  utmMax: 120
};

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@]{2,}$/;

function lerOpcional(raw, max, rotulo) {
  if (raw === undefined || raw === null) return { value: null };
  if (typeof raw !== 'string') return { error: `${rotulo} deve ser texto.` };
  const trimmed = raw.trim();
  if (!trimmed) return { value: null };
  if (trimmed.length > max) {
    return { error: `${rotulo} excede o limite de ${max} caracteres.` };
  }
  return { value: trimmed };
}

function validateCityState({ cidade, uf }) {
  const out = {};
  if (cidade !== undefined) {
    if (cidade === null || String(cidade).trim() === '') {
      out.cidade = null;
    } else if (typeof cidade !== 'string') {
      return { error: 'Cidade deve ser texto.' };
    } else {
      const clean = cidade.trim();
      if (clean.length < LIMITES.cidadeMin || clean.length > LIMITES.cidadeMax) {
        return { error: `Cidade deve ter entre ${LIMITES.cidadeMin} e ${LIMITES.cidadeMax} caracteres.` };
      }
      out.cidade = clean;
    }
  }
  if (uf !== undefined) {
    if (uf === null || String(uf).trim() === '') {
      out.uf = null;
    } else if (typeof uf !== 'string') {
      return { error: 'UF deve ser texto.' };
    } else {
      const cleanUf = uf.trim().toUpperCase();
      if (!UFS_VALIDAS.includes(cleanUf)) {
        return { error: 'UF inválida. Selecione uma sigla de estado brasileiro.' };
      }
      out.uf = cleanUf;
    }
  }
  return { value: out };
}

function validateStudentLeadPayload(payload) {
  const answers = (payload && typeof payload.answers === 'object' && payload.answers && !Array.isArray(payload.answers))
    ? payload.answers
    : null;
  const src = answers ? { ...payload, ...answers } : (payload && typeof payload === 'object' ? payload : {});
  const metadata = (payload && typeof payload.metadata === 'object' && payload.metadata && !Array.isArray(payload.metadata))
    ? payload.metadata
    : {};

  if (typeof src.nome !== 'string' || !src.nome.trim()) {
    return { error: 'Informe seu nome completo.' };
  }
  const nome = src.nome.trim();
  if (nome.length < LIMITES.nomeMin || nome.length > LIMITES.nomeMax) {
    return { error: `O nome deve ter entre ${LIMITES.nomeMin} e ${LIMITES.nomeMax} caracteres.` };
  }

  if (typeof src.whatsapp !== 'string' || !src.whatsapp.trim()) {
    return { error: 'Informe seu WhatsApp com DDD.' };
  }
  const whatsappRaw = src.whatsapp.trim();
  if (whatsappRaw.length > LIMITES.whatsappRawMax || /[a-zA-Z<>]/.test(whatsappRaw)) {
    return { error: 'WhatsApp inválido. Informe DDD + número (10 ou 11 dígitos).' };
  }
  const whatsapp = whatsappRaw.replace(/\D/g, '');
  if (whatsapp.length < 10 || whatsapp.length > 11) {
    return { error: 'WhatsApp inválido. Informe DDD + número (10 ou 11 dígitos).' };
  }

  const emailRes = lerOpcional(src.email, LIMITES.emailMax, 'E-mail');
  if (emailRes.error) return { error: emailRes.error };
  let email = null;
  if (emailRes.value) {
    email = emailRes.value.toLowerCase();
    if (!EMAIL_RE.test(email)) {
      return { error: 'E-mail inválido.' };
    }
  }

  if (typeof src.cidade_informada !== 'string' || !src.cidade_informada.trim()) {
    return { error: 'Informe a cidade em que procura academia.' };
  }
  const cidadeInformada = src.cidade_informada.trim();
  if (cidadeInformada.length < LIMITES.cidadeMin || cidadeInformada.length > LIMITES.cidadeMax) {
    return { error: `A cidade deve ter entre ${LIMITES.cidadeMin} e ${LIMITES.cidadeMax} caracteres.` };
  }

  if (typeof src.academia_id !== 'string' || !src.academia_id.trim()) {
    return { error: 'Academia indisponível para captação.' };
  }
  const academiaId = src.academia_id.trim();
  if (academiaId.length > LIMITES.academiaIdMax) {
    return { error: 'Academia indisponível para captação.' };
  }

  if (!Array.isArray(src.modalidades) || src.modalidades.length < 1 || src.modalidades.length > MODALIDADES.length) {
    return { error: `Selecione entre 1 e ${MODALIDADES.length} modalidades.` };
  }
  const modalidadesUnicas = new Set();
  for (const mod of src.modalidades) {
    if (typeof mod !== 'string' || !MODALIDADES.includes(mod)) {
      return { error: 'Uma ou mais modalidades informadas são inválidas.' };
    }
    if (modalidadesUnicas.has(mod)) {
      return { error: 'Modalidades duplicadas não são permitidas.' };
    }
    modalidadesUnicas.add(mod);
  }

  if (!PERIODOS_CONTATO.includes(src.periodo_contato)) {
    return { error: 'Selecione um período de contato válido.' };
  }

  const observacaoRes = lerOpcional(src.observacao, LIMITES.observacaoMax, 'Observação');
  if (observacaoRes.error) return { error: observacaoRes.error };

  if (src.consentimento_lgpd !== true) {
    return { error: 'É obrigatório confirmar o consentimento LGPD para prosseguir.' };
  }

  const cleanMeta = (val, max) => {
    if (typeof val !== 'string') return null;
    const t = val.trim().slice(0, max);
    return t || null;
  };
  const utms = (metadata.utms && typeof metadata.utms === 'object') ? metadata.utms : {};

  return {
    value: {
      academy_id: academiaId,
      nome,
      whatsapp,
      email,
      cidade_informada: cidadeInformada,
      modalidades: Array.from(modalidadesUnicas),
      periodo_contato: src.periodo_contato,
      observacao: observacaoRes.value,
      consentimento_lgpd: true,
      consentimento_em: new Date().toISOString(),
      origem_url: null,
      dispositivo: null,
      utm_source: null,
      utm_campaign: null
    }
  };
}

function normalizeOptionalPhone(raw, rotulo = 'Telefone do responsável') {
  if (raw === undefined) return { value: undefined };
  if (raw === null) return { value: null };
  if (typeof raw !== 'string') return { error: `${rotulo} deve ser texto.` };
  const trimmed = raw.trim();
  if (!trimmed) return { value: null };
  if (trimmed.length > LIMITES.whatsappRawMax || /[a-zA-Z<>]/.test(trimmed)) {
    return { error: `${rotulo} inválido. Informe DDD + número (10 ou 11 dígitos).` };
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 11) {
    return { error: `${rotulo} inválido. Informe DDD + número (10 ou 11 dígitos).` };
  }
  return { value: digits };
}

module.exports = {
  MODALIDADES,
  PERIODOS_CONTATO,
  LEAD_STATUSES,
  UFS_VALIDAS,
  LIMITES,
  normalizeOptionalPhone,
  validateCityState,
  validateStudentLeadPayload
};
