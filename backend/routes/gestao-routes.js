/*
  =============================================================================
  FitGesty — Rotas de gestão da academia (dashboard, catraca, equipamentos,
  financeiro, despesas e captação de alunos; reservas de equipamentos não têm rota HTTP)
  Regra geral: o academyId vem SEMPRE do token. Sessão sem academia (superadmin)
  recebe 403 — nunca uma consulta sem filtro de tenant (vazaria todas as academias).
  =============================================================================
*/

const db = require('../db');
const { LEAD_STATUSES } = require('../captacao-validation');
const { STATUS, send, sendOperationError, parseBody } = require('../http-utils');

async function handle({ req, res, pathname, method, searchParams, session, isDemo }) {
  const done = (status, payload) => { send(res, status, payload, {}, req); return true; };
  const academyId = session.academyId ? String(session.academyId) : null;
  const isAdmin = session.role === 'admin';
  const soGestor = () => done(STATUS.FORBIDDEN, { error: 'Acesso restrito ao gestor.' });
  const semAcademia = () => done(STATUS.FORBIDDEN, { error: 'Academia não vinculada à sessão.' });
  const rotaDaGestao = /^\/api\/(dashboard|catraca\/(status|estatisticas)|equipamentos|financeiro|despesas|captacao\/alunos)(\/|$)/.test(pathname);
  if (!rotaDaGestao) return false;

  // ── DASHBOARD & CATRACA (visão do gestor) ───────────────────────────────
  if (pathname === '/api/dashboard' && method === 'GET') {
    if (!isAdmin) return soGestor();
    if (isDemo) return done(STATUS.OK, { activeMembers: 2, pendingTasks: 1, accessibilityNotes: 1, presentesNaAcademia: 1 });
    if (!academyId) return semAcademia();
    return done(STATUS.OK, await db.buildDashboard(academyId));
  }

  if (pathname === '/api/catraca/status' && method === 'GET') {
    if (!isAdmin) return soGestor();
    if (isDemo) {
      return done(STATUS.OK, {
        totalPresentes: 1,
        presentesAgora: [{ aluno_id: 'demo-m1', aluno_nome: 'Carlos Demonstração', entrada_em: new Date().toISOString() }],
        historico: [{ id: 1, aluno_id: 'demo-m1', aluno_nome: 'Carlos Demonstração', tipo: 'ENTRADA', data_hora: new Date().toISOString() }]
      });
    }
    if (!academyId) return semAcademia();
    const fnStatus = db.getStatusCatraca || db.getStatusPresenca;
    return done(STATUS.OK, await fnStatus(academyId));
  }

  if (pathname === '/api/catraca/estatisticas' && method === 'GET') {
    if (!isAdmin) return soGestor();
    if (isDemo || typeof db.getEstatisticasCatraca !== 'function') {
      return done(STATUS.OK, { totalAcessos: 0, totalAlunos: 0, mediaAcessosPorAluno: 0, grid: {}, maxCelula: 1, rankingAlunos: [] });
    }
    if (!academyId) return semAcademia();
    return done(STATUS.OK, await db.getEstatisticasCatraca(academyId));
  }

  // ── EQUIPAMENTOS (leitura: gestor e funcionário; aluno não usa; escrita: gestor) ─
  if (pathname === '/api/equipamentos' && method === 'GET') {
    if (!isAdmin && session.role !== 'funcionario') {
      return done(STATUS.FORBIDDEN, { error: 'Acesso restrito à equipe da academia.' });
    }
    if (isDemo || typeof db.getEquipamentos !== 'function') return done(STATUS.OK, []);
    if (!academyId) return semAcademia();
    return done(STATUS.OK, await db.getEquipamentos(academyId));
  }

  if (pathname === '/api/equipamentos' && method === 'POST') {
    if (!isAdmin || isDemo) return soGestor();
    if (!academyId) return semAcademia();
    const payload = await parseBody(req);
    try {
      return done(STATUS.CREATED, await db.insertEquipamento(academyId, payload));
    } catch (err) {
      { sendOperationError(res, STATUS.BAD_REQUEST, err, req, 'gestao'); return true; }
    }
  }

  const equipMatch = pathname.match(/^\/api\/equipamentos\/([^/]+)$/);
  if (equipMatch && method === 'PUT') {
    if (!isAdmin || isDemo) return done(STATUS.FORBIDDEN, { error: 'Acesso restrito.' });
    if (!academyId) return semAcademia();
    const payload = await parseBody(req);
    try {
      // updateEquipamento filtra por id E academy_id: id de outra academia não casa nenhuma linha.
      return done(STATUS.OK, await db.updateEquipamento(academyId, equipMatch[1], payload));
    } catch (err) {
      { sendOperationError(res, STATUS.BAD_REQUEST, err, req, 'gestao'); return true; }
    }
  }

  if (equipMatch && method === 'DELETE') {
    if (!isAdmin || isDemo) return done(STATUS.FORBIDDEN, { error: 'Acesso restrito.' });
    if (!academyId) return semAcademia();
    return done(STATUS.OK, await db.deleteEquipamento(academyId, equipMatch[1]));
  }

  // ── FINANCEIRO & DESPESAS (somente gestor da academia) ──────────────────
  if (pathname === '/api/financeiro' && method === 'GET') {
    if (!isAdmin) return soGestor();
    if (isDemo || typeof db.getFinanceiroResumo !== 'function') {
      return done(STATUS.OK, {
        config: { despesasMensais: 0, precoMensal: 120, precoEstudante: 90, precoPremium: 180 },
        alunosAtivosPagantes: 0, faturamentoAtual: 0, despesasAtual: 0, lucroLiquido: 0, margem: '0.0', meses: []
      });
    }
    if (!academyId) return semAcademia();
    return done(STATUS.OK, await db.getFinanceiroResumo(academyId));
  }

  if (pathname === '/api/financeiro' && method === 'PUT') {
    if (!isAdmin || isDemo) return soGestor();
    if (!academyId) return semAcademia();
    if (typeof db.salvarFinanceiroConfig !== 'function') {
      return done(STATUS.BAD_REQUEST, { error: 'Função financeira não configurada em db.js.' });
    }
    const payload = await parseBody(req);
    if (!Array.isArray(payload.planos) || payload.planos.length < 1 || payload.planos.length > 10) {
      return done(STATUS.BAD_REQUEST, { error: 'Envie de 1 a 10 planos, cada um com nome, preço e duração em dias.' });
    }
    const planoInvalido = payload.planos.find(p => !p || !String(p.nome || '').trim() || String(p.nome).length > 80
      || !(Number(p.preco) >= 0) || !(Number(p.dias) >= 1 && Number(p.dias) <= 3650));
    if (planoInvalido) {
      return done(STATUS.BAD_REQUEST, { error: 'Cada plano precisa de nome (até 80 caracteres), preço (zero ou mais) e duração em dias (de 1 a 3650).' });
    }
    return done(STATUS.OK, await db.salvarFinanceiroConfig(academyId, payload));
  }

  if (pathname === '/api/despesas' && method === 'GET') {
    if (!isAdmin) return soGestor();
    if (isDemo || typeof db.listarDespesas !== 'function') return done(STATUS.OK, []);
    if (!academyId) return semAcademia();
    return done(STATUS.OK, await db.listarDespesas(academyId, searchParams.get('mes') || ''));
  }

  if (pathname === '/api/despesas' && method === 'POST') {
    if (!isAdmin || isDemo) return soGestor();
    if (!academyId) return semAcademia();
    const payload = await parseBody(req);
    try {
      return done(STATUS.CREATED, await db.inserirDespesa(academyId, payload));
    } catch (err) {
      { sendOperationError(res, STATUS.BAD_REQUEST, err, req, 'gestao'); return true; }
    }
  }

  const despesaMatch = pathname.match(/^\/api\/despesas\/([^/]+)$/);
  if (despesaMatch && method === 'DELETE') {
    if (!isAdmin || isDemo) return soGestor();
    if (!academyId) return semAcademia();
    return done(STATUS.OK, await db.excluirDespesa(academyId, despesaMatch[1]));
  }

  // ── CAPTAÇÃO DE ALUNOS (EXCLUSIVO ADMIN DO PLANO PRO) ─────────────────────
  if (pathname === '/api/captacao/alunos' && method === 'GET') {
    if (!isAdmin) return soGestor();
    if (isDemo) return done(STATUS.OK, { disponivel: false, plano: 'Demo' });
    if (!academyId) return semAcademia();
    const academy = await db.getAcademyById(academyId);
    const plano = academy ? academy.plan : null;
    if (!academy || plano !== 'Pro') {
      return done(STATUS.OK, { disponivel: false, plano });
    }
    const leads = await db.getStudentLeadsByAcademy(academyId);
    return done(STATUS.OK, { disponivel: true, leads });
  }

  const captacaoAlunoMatch = pathname.match(/^\/api\/captacao\/alunos\/([^/]+)$/);
  if (captacaoAlunoMatch && method === 'DELETE') {
    if (!isAdmin || isDemo) return soGestor();
    if (!academyId) return semAcademia();
    const academy = await db.getAcademyById(academyId);
    if (!academy || academy.plan !== 'Pro') {
      return done(STATUS.FORBIDDEN, { error: 'O funil de captação de alunos faz parte do plano Pro.' });
    }
    const removido = await db.deleteStudentLead(academyId, captacaoAlunoMatch[1]);
    if (!removido) return done(STATUS.NOT_FOUND, { error: 'Lead não encontrado.' });
    return done(STATUS.OK, { ok: true });
  }
  if (captacaoAlunoMatch && method === 'PUT') {
    if (!isAdmin || isDemo) return soGestor();
    if (!academyId) return semAcademia();
    const academy = await db.getAcademyById(academyId);
    if (!academy || academy.plan !== 'Pro') {
      return done(STATUS.FORBIDDEN, { error: 'O funil de captação de alunos faz parte do plano Pro.' });
    }
    const { status } = await parseBody(req);
    if (!LEAD_STATUSES.includes(status)) {
      return done(STATUS.BAD_REQUEST, { error: `Status inválido. Use: ${LEAD_STATUSES.join(', ')}.` });
    }
    const updated = await db.updateStudentLeadStatus(academyId, captacaoAlunoMatch[1], status);
    if (!updated) {
      return done(STATUS.NOT_FOUND, { error: 'Lead não encontrado.' });
    }
    return done(STATUS.OK, updated);
  }

  return false;
}

module.exports = { handle };
