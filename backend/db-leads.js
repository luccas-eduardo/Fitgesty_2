/*
  Leads (chatbot e funil de captação), configuração da plataforma e pedidos de privacidade (LGPD).
*/

const crypto = require('node:crypto');
const { sbFetch, orFallback, isInvalidUuid } = require('./db-core');

// ── LEADS DO CHATBOT (VÃO DIRETO PARA O SEU LOGIN MESTRE) ─────────────────
// `modalidades` é persistido como array JSON (jsonb no Supabase / array no banco local).
async function insertLead(data) {
  return await sbFetch('leads_demonstracao', {
    method: 'POST',
    single: true,
    body: {
      id: crypto.randomUUID(),
      nome: data.nome,
      whatsapp: data.whatsapp,
      email: data.email || null,
      segmento: data.segmento || null,
      situacao_negocio: data.situacao_negocio || null,
      tamanho_alunos: data.tamanho_alunos || null,
      modalidades: Array.isArray(data.modalidades) ? data.modalidades : null,
      objetivo: data.objetivo || null,
      nome_academia: data.nome_academia || null,
      cidade: data.cidade || null,
      observacao: data.observacao || null,
      consentimento_lgpd: Boolean(data.consentimento_lgpd),
      consentimento_em: data.consentimento_em || null,
      origem_url: null,
      dispositivo: data.dispositivo || null,
      utm_source: data.utm_source || null,
      utm_campaign: data.utm_campaign || null,
      status: 'novo',
      criado_em: new Date().toISOString()
    }
  });
}

async function getPlataformaValor(chave) {
  const linhas = await orFallback(sbFetch('plataforma_config', {
    query: `chave=eq.${encodeURIComponent(chave)}&limit=1`
  }), []);
  return Array.isArray(linhas) && linhas[0] ? linhas[0].valor : null;
}

async function setPlataformaValor(chave, valor) {
  const existentes = await sbFetch('plataforma_config', {
    query: `chave=eq.${encodeURIComponent(chave)}&select=chave`
  });
  const agora = new Date().toISOString();
  if (Array.isArray(existentes) && existentes.length > 0) {
    return sbFetch('plataforma_config', {
      method: 'PATCH',
      query: `chave=eq.${encodeURIComponent(chave)}`,
      body: { valor, atualizado_em: agora }
    });
  }
  return sbFetch('plataforma_config', {
    method: 'POST',
    body: { chave, valor, atualizado_em: agora }
  });
}

async function insertPedidoPrivacidade(data) {
  return await sbFetch('pedidos_privacidade', {
    method: 'POST',
    single: true,
    body: {
      id: crypto.randomUUID(),
      nome: data.nome,
      contato: data.contato,
      tipo: data.tipo,
      observacao: data.observacao || null,
      status: 'aberto',
      criado_em: new Date().toISOString()
    }
  });
}

async function getPedidosPrivacidade() {
  return (await orFallback(sbFetch('pedidos_privacidade', { query: 'order=criado_em.desc&limit=500' }), [])) || [];
}

async function updatePedidoPrivacidadeStatus(id, status) {
  try {
    return await sbFetch('pedidos_privacidade', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(id)}`,
      single: true,
      body: { status }
    });
  } catch (err) {
    if (isInvalidUuid(err)) return null;
    throw err;
  }
}

async function deletePedidoPrivacidade(id) {
  try {
    const removidos = await sbFetch('pedidos_privacidade', {
      method: 'DELETE',
      query: `id=eq.${encodeURIComponent(id)}`
    });
    return Array.isArray(removidos) ? removidos.length > 0 : Boolean(removidos);
  } catch (err) {
    if (isInvalidUuid(err)) return false;
    throw err;
  }
}

async function deleteLead(id) {
  try {
    const removidos = await sbFetch('leads_demonstracao', {
      method: 'DELETE',
      query: `id=eq.${encodeURIComponent(id)}`
    });
    return Array.isArray(removidos) ? removidos.length > 0 : Boolean(removidos);
  } catch (err) {
    if (isInvalidUuid(err)) return false;
    throw err;
  }
}

async function deleteStudentLead(academyId, id) {
  try {
    const removidos = await orFallback(sbFetch('leads_alunos', {
      method: 'DELETE',
      query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}`
    }), []);
    return Array.isArray(removidos) && removidos.length > 0;
  } catch (err) {
    if (isInvalidUuid(err)) return false;
    throw err;
  }
}

async function getLeads() {
  return (await sbFetch('leads_demonstracao', { query: 'order=criado_em.desc' })) || [];
}

async function updateLeadStatus(id, status) {
  try {
    return await sbFetch('leads_demonstracao', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(id)}`,
      single: true,
      body: { status }
    });
  } catch (err) {
    if (isInvalidUuid(err)) return null;
    throw err;
  }
}

// ── CAPTAÇÃO DE ALUNOS (FUNIL PRO -> PAINEL DO DONO DA ACADEMIA) ──────────
function normalizeCityText(str) {
  return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

async function searchActiveProAcademiesByCity(cidadeQuery) {
  const termo = normalizeCityText(cidadeQuery);
  if (termo.length < 2) return [];
  const rows = (await sbFetch('academies', {
    query: 'select=id,name,cidade,uf&plan=eq.Pro&status=eq.Ativa&order=name.asc&limit=500'
  })) || [];
  const filtradas = [];
  for (const row of rows) {
    const cidadeStr = String(row.cidade || '').trim();
    if (!cidadeStr) continue;
    if (!normalizeCityText(cidadeStr).includes(termo)) continue;
    filtradas.push({ id: row.id, nome: row.name, cidade: cidadeStr, uf: row.uf || null });
    if (filtradas.length >= 20) break;
  }
  return filtradas;
}

async function insertStudentLead(data) {
  return await sbFetch('leads_alunos', {
    method: 'POST',
    single: true,
    body: {
      id: crypto.randomUUID(),
      academy_id: String(data.academy_id),
      nome: data.nome,
      whatsapp: data.whatsapp,
      email: data.email || null,
      cidade_informada: data.cidade_informada,
      modalidades: Array.isArray(data.modalidades) ? data.modalidades : [],
      periodo_contato: data.periodo_contato,
      observacao: data.observacao || null,
      consentimento_lgpd: Boolean(data.consentimento_lgpd),
      consentimento_em: data.consentimento_em || new Date().toISOString(),
      origem_url: null,
      dispositivo: null,
      utm_source: null,
      utm_campaign: null,
      status: 'novo',
      criado_em: new Date().toISOString()
    }
  });
}

async function getStudentLeadsByAcademy(academyId) {
  try {
    return (await orFallback(
      sbFetch('leads_alunos', { query: `academy_id=eq.${encodeURIComponent(academyId)}&order=criado_em.desc&limit=500` }),
      []
    )) || [];
  } catch (err) {
    if (isInvalidUuid(err)) return [];
    throw err;
  }
}

async function updateStudentLeadStatus(academyId, id, status) {
  try {
    return await orFallback(
      sbFetch('leads_alunos', {
        method: 'PATCH',
        query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}`,
        single: true,
        body: { status }
      }),
      null
    );
  } catch (err) {
    if (isInvalidUuid(err)) return null;
    throw err;
  }
}

module.exports = {
  insertLead,
  getPlataformaValor,
  setPlataformaValor,
  insertPedidoPrivacidade,
  getPedidosPrivacidade,
  updatePedidoPrivacidadeStatus,
  deletePedidoPrivacidade,
  deleteLead,
  deleteStudentLead,
  getLeads,
  updateLeadStatus,
  searchActiveProAcademiesByCity,
  insertStudentLead,
  getStudentLeadsByAcademy,
  updateStudentLeadStatus
};
