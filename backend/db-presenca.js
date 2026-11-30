/*
  Presença & catraca (isolada por academia): entradas, saídas, status e estatísticas.
*/

const { sbFetch, TZ_APP, JANELA_PRESENCA_MS, diaLocal } = require('./db-core');
const { getMembers } = require('./db-membros');

// Formatador criado uma vez (por chamada custa ~95 µs). Mesmas opções do toLocaleString antigo.
const FMT_HORA_LOCAL = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ_APP, hour12: false,
  year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', second: 'numeric'
});

function dataLocalDe(dt) {
  if (Number.isNaN(dt.getTime())) return new Date(NaN);
  return new Date(FMT_HORA_LOCAL.format(dt));
}

// ── PRESENÇA & CATRACA (ISOLADA POR ACADEMIA) ─────────────────────────────

async function ultimaPresenca(alunoId) {
  return await sbFetch('acessos', {
    query: `aluno_id=eq.${encodeURIComponent(alunoId)}&order=data_hora.desc,id.desc&limit=1`,
    single: true
  });
}

function isPlanoVencido(member) {
  if (!member || !member.planEndDate) return false;
  const hoje = diaLocal(new Date().toISOString());
  return String(member.planEndDate).slice(0, 10) < hoje;
}

async function temEntradaAberta(alunoId) {
  const ultimo = await ultimaPresenca(alunoId);
  return Boolean(
    ultimo && ultimo.tipo === 'ENTRADA'
    && Date.now() - new Date(ultimo.data_hora).getTime() < JANELA_PRESENCA_MS
  );
}

async function registrarEntradaApp({ academyId, alunoId, alunoNome, dataHora }) {
  if (!dataHora) {
    const ultimo = await ultimaPresenca(alunoId);
    if (ultimo && ultimo.tipo === 'ENTRADA'
        && Date.now() - new Date(ultimo.data_hora).getTime() < JANELA_PRESENCA_MS) {
      return { registrada: false, jaPresente: true, desde: ultimo.data_hora };
    }
  }
  const agora = dataHora ? new Date(dataHora).toISOString() : new Date().toISOString();
  await sbFetch('acessos', {
    method: 'POST',
    single: true,
    body: {
      academy_id: academyId,
      aluno_id: alunoId,
      aluno_nome: alunoNome,
      tipo: 'ENTRADA',
      metodo: 'app',
      data_hora: agora
    }
  });
  return { registrada: true, jaPresente: false, desde: agora };
}

async function registrarPresencaBiometrica({ academyId, alunoId, alunoNome }) {
  const ultimo = await ultimaPresenca(alunoId);
  if (ultimo && ultimo.tipo === 'ENTRADA' &&
      Date.now() - new Date(ultimo.data_hora).getTime() < JANELA_PRESENCA_MS) {
    return { registrada: false, jaPresente: true, desde: ultimo.data_hora };
  }
  const agora = new Date().toISOString();
  await sbFetch('acessos', {
    method: 'POST',
    single: true,
    body: {
      academy_id: academyId,
      aluno_id: alunoId,
      aluno_nome: alunoNome,
      tipo: 'ENTRADA',
      metodo: 'biometria-login',
      data_hora: agora
    }
  });
  return { registrada: true, jaPresente: false, desde: agora };
}

async function registrarSaidaCatraca({ academyId, alunoId, alunoNome, metodo = 'finalizar-treino', dataHora }) {
  const agora = dataHora ? new Date(dataHora).toISOString() : new Date().toISOString();
  await sbFetch('acessos', {
    method: 'POST',
    single: true,
    body: {
      academy_id: academyId,
      aluno_id: alunoId,
      aluno_nome: alunoNome,
      tipo: 'SAIDA',
      metodo,
      data_hora: agora
    }
  });
  return { tipo: 'SAIDA', data_hora: agora };
}

async function getStatusPresenca(academyId) {
  const q = academyId
    ? `academy_id=eq.${encodeURIComponent(academyId)}&order=data_hora.desc,id.desc&limit=1000`
    : 'order=data_hora.desc,id.desc&limit=1000';
  const todos = (await sbFetch('acessos', { query: q })) || [];
  const historico = todos.slice(0, 25);

  const hoje = diaLocal(new Date().toISOString());
  let entradasHoje = 0;
  let saidasHoje = 0;
  for (const reg of todos) {
    if (!reg.data_hora || diaLocal(reg.data_hora) !== hoje) continue;
    if (reg.tipo === 'ENTRADA') entradasHoje++;
    else if (reg.tipo === 'SAIDA') saidasHoje++;
  }

  const ultimoPorAluno = new Map();
  for (let i = todos.length - 1; i >= 0; i--) ultimoPorAluno.set(todos[i].aluno_id, todos[i]);

  const presentesAgora = [];
  ultimoPorAluno.forEach((reg) => {
    if (reg.tipo === 'ENTRADA' && Date.now() - new Date(reg.data_hora).getTime() < JANELA_PRESENCA_MS) {
      presentesAgora.push({ aluno_id: reg.aluno_id, aluno_nome: reg.aluno_nome, entrada_em: reg.data_hora });
    }
  });

  return { totalPresentes: presentesAgora.length, presentesAgora, entradasHoje, saidasHoje, historico };
}

// ── ESTATÍSTICAS DE CATRACA & HEATMAP REAL ────────────────────────────────
async function getEstatisticasCatraca(academyId) {
  const [members, acessos] = await Promise.all([
    getMembers(academyId),
    sbFetch('acessos', { query: `academy_id=eq.${encodeURIComponent(academyId)}&order=id.desc&limit=1500` })
  ]);

  const entradas = (acessos || []).filter(a => a.tipo === 'ENTRADA');
  const totalAlunos = members.length;

  const diasMap = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const faixas = [6, 8, 10, 12, 14, 16, 18, 20, 22];
  const grid = {};
  let maxCelula = 0;

  const contagemPorAluno = new Map();

  for (const reg of entradas) {
    const dt = new Date(reg.data_hora);
    const localDt = dataLocalDe(dt);
    const dia = diasMap[localDt.getDay()];
    const hr = localDt.getHours();

    let faixaEscolhida = faixas[0];
    for (const f of faixas) {
      if (hr >= f) faixaEscolhida = f;
    }
    const chave = `${dia}-${String(faixaEscolhida).padStart(2, '0')}h`;
    grid[chave] = (grid[chave] || 0) + 1;
    if (grid[chave] > maxCelula) maxCelula = grid[chave];

    const prev = contagemPorAluno.get(reg.aluno_id) || { alunoId: reg.aluno_id, nome: reg.aluno_nome, acessos: 0, ultimoAcesso: reg.data_hora };
    prev.acessos += 1;
    contagemPorAluno.set(reg.aluno_id, prev);
  }

  const rankingAlunos = members.map(m => {
    const stat = contagemPorAluno.get(m.id);
    return {
      id: m.id,
      name: m.name,
      plan: m.plan,
      status: m.status,
      totalAcessos: stat ? stat.acessos : 0,
      ultimoAcesso: stat ? stat.ultimoAcesso : null
    };
  }).sort((a, b) => b.totalAcessos - a.totalAcessos);

  return {
    totalAcessos: entradas.length,
    totalAlunos,
    mediaAcessosPorAluno: totalAlunos > 0 ? Number((entradas.length / totalAlunos).toFixed(1)) : 0,
    grid,
    maxCelula: Math.max(1, maxCelula),
    rankingAlunos
  };
}

module.exports = {
  isPlanoVencido,
  temEntradaAberta,
  registrarEntradaApp,
  registrarPresencaBiometrica,
  registrarSaidaCatraca,
  getStatusPresenca,
  getEstatisticasCatraca
};
