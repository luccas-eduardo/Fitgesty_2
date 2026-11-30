/*
  =============================================================================
  FitGesty — Validação estrita de captura de leads B2B (Onda 3A)
  Valida no servidor (nunca confia no front) e devolve texto cru normalizado.
  O escape HTML ocorre apenas na exibição (frontend), evitando dupla codificação.
  =============================================================================
*/

const SITUACOES_NEGOCIO = [
  'Já está em funcionamento',
  'Vou inaugurar'
];

const TAMANHOS_ALUNOS = [
  'Até 200 alunos',
  '200 a 1.000 alunos',
  'Mais de 1.000 alunos ou rede'
];

const MODALIDADES = [
  'Musculação',
  'Funcional / Cross',
  'Pilates',
  'Lutas',
  'Bike Indoor',
  'Yoga',
  'Natação',
  'Dança',
  'Outras'
];

const OBJETIVOS = [
  'Gestão financeira & redução de churn',
  'Controle de acesso (catraca)',
  'Captação de alunos',
  'Portal do aluno'
];

const LIMITES = {
  nomeMin: 2,
  nomeMax: 120,
  whatsappRawMax: 30,
  emailMax: 160,
  segmentoMax: 80,
  nomeAcademiaMax: 120,
  cidadeMax: 80,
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

function validateLeadPayload(payload) {
  const answers = (payload && typeof payload.answers === 'object' && payload.answers && !Array.isArray(payload.answers))
    ? payload.answers
    : null;
  const src = answers ? { ...payload, ...answers } : (payload && typeof payload === 'object' ? payload : {});
  const metadata = (payload && typeof payload.metadata === 'object' && payload.metadata && !Array.isArray(payload.metadata))
    ? payload.metadata
    : {};

  const nomeRaw = src.nome !== undefined ? src.nome : src.fullName;
  if (typeof nomeRaw !== 'string' || !nomeRaw.trim()) {
    return { error: 'Informe seu nome completo.' };
  }
  const nome = nomeRaw.trim();
  if (nome.length < LIMITES.nomeMin) {
    return { error: 'O nome deve ter pelo menos 2 caracteres.' };
  }
  if (nome.length > LIMITES.nomeMax) {
    return { error: `O nome excede o limite de ${LIMITES.nomeMax} caracteres.` };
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

  if (typeof src.email !== 'string' || !src.email.trim()) {
    return { error: 'Informe seu e-mail.' };
  }
  const email = src.email.trim().toLowerCase();
  if (email.length > LIMITES.emailMax || !EMAIL_RE.test(email)) {
    return { error: 'E-mail inválido.' };
  }

  if (!SITUACOES_NEGOCIO.includes(src.situacao_negocio)) {
    return { error: 'Selecione uma situação do negócio válida.' };
  }

  if (!TAMANHOS_ALUNOS.includes(src.tamanho_alunos)) {
    return { error: 'Selecione um tamanho de operação válido.' };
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

  if (!OBJETIVOS.includes(src.objetivo)) {
    return { error: 'Selecione um objetivo principal válido.' };
  }

  const nomeAcademia = lerOpcional(src.nome_academia, LIMITES.nomeAcademiaMax, 'Nome da academia');
  if (nomeAcademia.error) return { error: nomeAcademia.error };

  const cidade = lerOpcional(src.cidade, LIMITES.cidadeMax, 'Cidade');
  if (cidade.error) return { error: cidade.error };

  const observacao = lerOpcional(src.observacao, LIMITES.observacaoMax, 'Observação');
  if (observacao.error) return { error: observacao.error };

  const segmento = lerOpcional(src.segmento, LIMITES.segmentoMax, 'Segmento');
  if (segmento.error) return { error: segmento.error };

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
      nome,
      whatsapp,
      email,
      segmento: segmento.value,
      situacao_negocio: src.situacao_negocio,
      tamanho_alunos: src.tamanho_alunos,
      modalidades: Array.from(modalidadesUnicas),
      objetivo: src.objetivo,
      nome_academia: nomeAcademia.value,
      cidade: cidade.value,
      observacao: observacao.value,
      consentimento_lgpd: true,
      consentimento_em: new Date().toISOString(),
      origem_url: null,
      dispositivo: metadata.device === 'mobile' ? 'mobile' : 'desktop',
      utm_source: cleanMeta(utms.source, LIMITES.utmMax),
      utm_campaign: cleanMeta(utms.campaign, LIMITES.utmMax)
    }
  };
}

module.exports = {
  SITUACOES_NEGOCIO,
  TAMANHOS_ALUNOS,
  MODALIDADES,
  OBJETIVOS,
  LIMITES,
  validateLeadPayload
};
