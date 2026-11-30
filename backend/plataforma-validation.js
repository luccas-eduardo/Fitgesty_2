/*
  =============================================================================
  FitGesty — Validação da configuração da plataforma (superadmin)
  Planos SaaS (preço cobrado das academias) e despesas da plataforma.
  Valida no servidor; devolve valores normalizados ou { error }.
  =============================================================================
*/

const LIMITES = {
  planos: 10,
  planoId: 40,
  planoNome: 80,
  precoMax: 100000,
  despesas: 500,
  mes: 7,
  descricao: 120,
  categoria: 60,
  valorMax: 10000000
};

function validatePlanos(lista) {
  if (!Array.isArray(lista) || lista.length < 1 || lista.length > LIMITES.planos) {
    return { error: `Informe de 1 a ${LIMITES.planos} planos.` };
  }
  const ids = new Set();
  const out = [];
  for (const p of lista) {
    if (!p || typeof p !== 'object') return { error: 'Plano inválido.' };
    const id = typeof p.id === 'string' ? p.id.trim() : '';
    const nome = typeof p.nome === 'string' ? p.nome.trim() : '';
    const preco = Number(p.preco);
    if (!id || id.length > LIMITES.planoId) return { error: 'Identificador de plano inválido.' };
    if (!nome || nome.length > LIMITES.planoNome) return { error: `Nome do plano deve ter de 1 a ${LIMITES.planoNome} caracteres.` };
    if (!Number.isFinite(preco) || preco < 0 || preco > LIMITES.precoMax) return { error: 'Preço de plano inválido.' };
    if (ids.has(id)) return { error: 'Planos duplicados não são permitidos.' };
    ids.add(id);
    out.push({ id, nome, preco: Math.round(preco * 100) / 100 });
  }
  return { value: out };
}

function validateDespesas(lista) {
  if (!Array.isArray(lista) || lista.length > LIMITES.despesas) {
    return { error: `Informe no máximo ${LIMITES.despesas} despesas.` };
  }
  const out = [];
  for (const d of lista) {
    if (!d || typeof d !== 'object') return { error: 'Despesa inválida.' };
    const id = typeof d.id === 'string' ? d.id.trim() : '';
    const mes = typeof d.mes === 'string' ? d.mes.trim() : '';
    const categoria = typeof d.categoria === 'string' ? d.categoria.trim() : '';
    const descricao = typeof d.descricao === 'string' ? d.descricao.trim() : '';
    const valor = Number(d.valor);
    if (!id || id.length > 60) return { error: 'Identificador de despesa inválido.' };
    if (!/^\d{4}-\d{2}$/.test(mes) || mes.length > LIMITES.mes) return { error: 'Mês da despesa deve estar no formato AAAA-MM.' };
    if (!categoria || categoria.length > LIMITES.categoria) return { error: 'Categoria de despesa inválida.' };
    if (!descricao || descricao.length > LIMITES.descricao) return { error: `Descrição deve ter de 1 a ${LIMITES.descricao} caracteres.` };
    if (!Number.isFinite(valor) || valor < 0 || valor > LIMITES.valorMax) return { error: 'Valor de despesa inválido.' };
    out.push({ id, mes, categoria, descricao, valor: Math.round(valor * 100) / 100 });
  }
  return { value: out };
}

module.exports = { validatePlanos, validateDespesas, LIMITES };
