/*
  Treinos do aluno (XP, streak, resumo) e fichas de treino A–D.
*/

const crypto = require('node:crypto');
const {
  sbFetch, orFallback, colAusente, isMissingTable,
  erroValidacao, tabelaAusente, diaLocal, JANELA_PRESENCA_MS
} = require('./db-core');

// ── TREINOS DO ALUNO ──────────────────────────────────────────────────────
const TIPOS_TREINO = ['Musculação', 'Cardio', 'Funcional', 'Aula Coletiva', 'Alongamento'];
const XP_POR_TREINO = 100;
const XP_POR_DIA_PRESENTE = 50;
const XP_POR_NIVEL = 10000;
const META_MINUTOS_DIA = 30;

function mapTreino(row) {
  return {
    id: row.id,
    alunoId: row.aluno_id,
    alunoNome: row.aluno_nome,
    tipo: row.tipo,
    minutos: row.minutos,
    xp: row.xp == null ? XP_POR_TREINO : Number(row.xp),
    exercicios: Array.isArray(row.exercicios) ? row.exercicios : [],
    dataHora: row.data_hora,
    created_at: row.data_hora
  };
}

// Treino reenviado depois de ficar offline mantém a data original (até 14 dias, nunca no futuro).
function dataValida(valor) {
  const t = valor ? new Date(valor).getTime() : NaN;
  const agora = Date.now();
  if (Number.isFinite(t) && t <= agora && agora - t <= 14 * 24 * 60 * 60 * 1000) return new Date(t).toISOString();
  return new Date().toISOString();
}


const XP_POR_EXERCICIO = 100;
const MAX_EXERCICIOS_TREINO = 40;

function sanearExerciciosTreino(lista) {
  if (!Array.isArray(lista)) return [];
  const out = [];
  for (const item of lista) {
    if (!item || typeof item !== 'object') continue;
    const nome = String(item.nome || '').trim().slice(0, 80);
    const series = String(item.series || '').trim().slice(0, 40);
    if (!nome) continue;
    out.push({ nome, series });
    if (out.length >= MAX_EXERCICIOS_TREINO) break;
  }
  return out;
}

// "tipo" pode ser um dos 5 tipos OU o nome da ficha (ex.: "Treino A — Peito e Tríceps").
async function registrarTreino({ academyId, alunoId, alunoNome, tipo, minutos, exercicios, dataHora }) {
  const nomeTreino = String(tipo || '').trim().slice(0, 80);
  if (!nomeTreino) throw erroValidacao('Informe o tipo de treino.');
  const min = Math.round(Number(minutos));
  if (!Number.isFinite(min) || min < 1 || min > 300) throw erroValidacao('Informe a duração entre 1 e 300 minutos.');
  const exerciciosSaneados = sanearExerciciosTreino(exercicios);
  const xpGanho = exerciciosSaneados.length * XP_POR_EXERCICIO;

  const base = {
    id: crypto.randomUUID(),
    academy_id: academyId,
    aluno_id: alunoId,
    aluno_nome: alunoNome,
    tipo: nomeTreino,
    minutos: min,
    data_hora: dataValida(dataHora)
  };
  let row;
  try {
    row = await sbFetch('treinos', { method: 'POST', single: true, body: { ...base, xp: xpGanho, exercicios: exerciciosSaneados } });
  } catch (err) {
    if (colAusente(err, 'exercicios')) {
      try {
        row = await sbFetch('treinos', { method: 'POST', single: true, body: { ...base, xp: xpGanho } });
      } catch (err2) {
        if (colAusente(err2, 'xp')) row = await sbFetch('treinos', { method: 'POST', single: true, body: base });
        else throw err2;
      }
    } else if (colAusente(err, 'xp')) {
      row = await sbFetch('treinos', { method: 'POST', single: true, body: { ...base, exercicios: exerciciosSaneados } });
    } else throw err;
  }
  return mapTreino(row);
}

async function getTreinosAluno(alunoId, limit = 30) {
  const lim = Math.min(100, Math.max(1, Math.round(Number(limit) || 30)));
  const q = `aluno_id=eq.${encodeURIComponent(alunoId)}&order=data_hora.desc&limit=${lim}`;
  return ((await orFallback(sbFetch('treinos', { query: q }), [])) || []).map(mapTreino);
}

async function getTreinosAcademia(academyId, limit = 40) {
  const q = academyId
    ? `academy_id=eq.${encodeURIComponent(academyId)}&order=data_hora.desc&limit=${limit}`
    : `order=data_hora.desc&limit=${limit}`;
  return ((await orFallback(sbFetch('treinos', { query: q }), [])) || []).map(mapTreino);
}

async function getResumoAluno(alunoId) {
  const id = encodeURIComponent(alunoId);
  const [treinosRows, acessosRows] = await Promise.all([
    orFallback(sbFetch('treinos', { query: `aluno_id=eq.${id}&order=data_hora.desc&limit=1000` }), []),
    sbFetch('acessos', { query: `aluno_id=eq.${id}&order=data_hora.desc,id.desc&limit=1000` })
  ]);
  const treinos = (treinosRows || []).map(mapTreino);
  const entradas = (acessosRows || []).filter(a => a.tipo === 'ENTRADA');

  const hoje = diaLocal(new Date().toISOString());
  const treinosHoje = treinos.filter(t => diaLocal(t.dataHora) === hoje);
  const minutosHoje = treinosHoje.reduce((acc, t) => acc + (t.minutos || 0), 0);

  const diasPresenca = new Set(entradas.map(a => diaLocal(a.data_hora)));
  const diasAtivos = new Set([...diasPresenca, ...treinos.map(t => diaLocal(t.dataHora))]);

  let streak = 0;
  const cursor = new Date();
  if (!diasAtivos.has(diaLocal(cursor.toISOString()))) cursor.setDate(cursor.getDate() - 1);
  while (diasAtivos.has(diaLocal(cursor.toISOString()))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  const xp = treinos.reduce((acc, t) => acc + t.xp, 0) + diasPresenca.size * XP_POR_DIA_PRESENTE;
  const nivel = Math.floor(xp / XP_POR_NIVEL) + 1;
  const tier = nivel >= 10 ? 'Atleta Pro' : nivel >= 5 ? 'Atleta' : 'Iniciante';
  const ultimoAcesso = Array.isArray(acessosRows) && acessosRows.length > 0 ? acessosRows[0] : null;
  const entradaAberta = Boolean(
    ultimoAcesso && ultimoAcesso.tipo === 'ENTRADA'
    && Date.now() - new Date(ultimoAcesso.data_hora).getTime() < JANELA_PRESENCA_MS
  );

  const limite35d = diaLocal(new Date(Date.now() - 34 * 86400000).toISOString());
  const diasAtivosLista = Array.from(diasAtivos)
    .filter(d => d >= limite35d && d <= hoje)
    .sort();

  return {
    tipos: TIPOS_TREINO,
    metaMinutos: META_MINUTOS_DIA,
    treinosHoje,
    minutosHoje,
    totalTreinos: treinos.length,
    totalPresencas: diasPresenca.size,
    presenteHoje: diasPresenca.has(hoje),
    diasAtivos: diasAtivosLista,
    presenca: {
      presente: entradaAberta,
      desde: entradaAberta ? ultimoAcesso.data_hora : null
    },
    streak,
    xp,
    nivel,
    tier,
    xpNoNivel: xp % XP_POR_NIVEL,
    xpPorNivel: XP_POR_NIVEL
  };
}

// ── FICHAS DE TREINO (A–D) SALVAS NO SERVIDOR, PARA SINCRONIZAR CELULAR E PC ─
const LETRAS_FICHA = ['A', 'B', 'C', 'D'];

function sanearFichas(dados) {
  const out = {};
  for (const letra of LETRAS_FICHA) {
    const f = dados && dados[letra];
    if (!f) continue;
    const exercicios = (Array.isArray(f.exercicios) ? f.exercicios : []).slice(0, 40).map((e, i) => ({
      id: String(e.id || `${letra}_${i}`).slice(0, 60),
      nome: String(e.nome || 'Exercício').trim().slice(0, 80),
      series: String(e.series || '3x12').trim().slice(0, 20),
      concluido: Boolean(e.concluido)
    }));
    out[letra] = {
      grupo: String(f.grupo || '').trim().slice(0, 60),
      minutos: Math.max(5, Math.min(300, Math.round(Number(f.minutos) || 45))),
      exercicios
    };
  }
  return out;
}

async function getFichasAluno(alunoId) {
  const row = await sbFetch('fichas_treino', {
    query: `aluno_id=eq.${encodeURIComponent(alunoId)}&limit=1`,
    single: true
  }).catch(err => { throw isMissingTable(err) ? tabelaAusente('fichas_treino') : err; });
  if (!row) return null;
  return { fichas: row.dados || {}, ativa: row.ativa || 'A', updatedAt: row.updated_at };
}

async function salvarFichasAluno({ academyId, alunoId, fichas, ativa }) {
  const dados = sanearFichas(fichas);
  const letra = LETRAS_FICHA.includes(ativa) ? ativa : 'A';
  const agora = new Date().toISOString();
  try {
    const existe = await sbFetch('fichas_treino', {
      query: `aluno_id=eq.${encodeURIComponent(alunoId)}&limit=1`,
      single: true
    });
    if (existe) {
      await sbFetch('fichas_treino', {
        method: 'PATCH',
        query: `aluno_id=eq.${encodeURIComponent(alunoId)}`,
        body: { dados, ativa: letra, updated_at: agora }
      });
    } else {
      await sbFetch('fichas_treino', {
        method: 'POST',
        body: { aluno_id: String(alunoId), academy_id: academyId ? String(academyId) : null, dados, ativa: letra, updated_at: agora }
      });
    }
  } catch (err) {
    throw isMissingTable(err) ? tabelaAusente('fichas_treino') : err;
  }
  return { fichas: dados, ativa: letra, updatedAt: agora };
}

module.exports = {
  registrarTreino,
  getTreinosAluno,
  getTreinosAcademia,
  getResumoAluno,
  getFichasAluno,
  salvarFichasAluno
};
