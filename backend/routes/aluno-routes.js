/*
  =============================================================================
  FitGesty — Rotas do aluno (catraca de saída, resumo, dashboard, fichas, treinos)
  Escopo: o aluno só enxerga/altera os PRÓPRIOS dados. O memberId vem SEMPRE do
  token (nunca do corpo/URL) e o cadastro precisa pertencer à academia da sessão.
  =============================================================================
*/

const db = require('../db');
const { STATUS, send, parseBody } = require('../http-utils');

async function handle({ req, res, pathname, method, session, isDemo }) {
  const done = (status, payload) => { send(res, status, payload, {}, req); return true; };
  const soAluno = () => session.role !== 'aluno' || isDemo || !session.memberId;

  if (pathname === '/api/catraca/passagem' && method === 'POST') {
    if (session.role !== 'aluno') {
      return done(STATUS.FORBIDDEN, { liberado: false, mensagem: 'Acesso restrito ao aluno.' });
    }
    if (isDemo) {
      return done(STATUS.FORBIDDEN, { liberado: false, mensagem: 'Modo Demonstração.' });
    }
    const payload = await parseBody(req);
    const tipo = payload && payload.tipo;
    if (tipo !== 'ENTRADA' && tipo !== 'SAIDA') {
      return done(STATUS.BAD_REQUEST, { liberado: false, mensagem: 'Tipo de passagem inválido.' });
    }
    const member = session.memberId ? await db.getMemberById(session.memberId) : null;
    if (!member || String(member.academyId) !== String(session.academyId)) {
      return done(STATUS.NOT_FOUND, { liberado: false, mensagem: 'Aluno não encontrado.' });
    }

    if (tipo === 'ENTRADA') {
      if (member.status !== 'Ativo') {
        return done(STATUS.FORBIDDEN, {
          liberado: false,
          mensagem: 'Matrícula indisponível para entrada. Procure a recepção.'
        });
      }
      if (db.isPlanoVencido && db.isPlanoVencido(member)) {
        return done(STATUS.FORBIDDEN, {
          liberado: false,
          mensagem: 'Seu plano está vencido. Procure a recepção.'
        });
      }
      const resEntrada = await db.registrarEntradaApp({
        academyId: session.academyId,
        alunoId: member.id,
        alunoNome: member.name
      });
      const hora = new Date(resEntrada.desde || new Date().toISOString()).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: db.TZ_APP
      });
      return done(STATUS.OK, {
        liberado: true,
        tipo: 'ENTRADA',
        jaPresente: Boolean(resEntrada.jaPresente),
        desde: resEntrada.desde,
        mensagem: resEntrada.jaPresente
          ? `Você já está na academia desde ${hora}.`
          : `🟢 Entrada registrada às ${hora}. Bom treino, ${member.name}!`
      });
    }

    const aberta = await db.temEntradaAberta(member.id);
    if (!aberta) {
      return done(STATUS.CONFLICT, {
        liberado: false,
        mensagem: 'Você ainda não registrou entrada hoje.'
      });
    }

    const fnSaida = db.registrarSaidaCatraca || db.registrarPassagemCatraca;
    const reg = await fnSaida({
      academyId: session.academyId,
      alunoId: member.id,
      alunoNome: member.name,
      tipoForcado: 'SAIDA',
      metodo: 'app'
    });

    const hora = new Date(reg.data_hora || new Date().toISOString()).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: db.TZ_APP
    });
    return done(STATUS.OK, {
      liberado: true,
      tipo: 'SAIDA',
      mensagem: `🟠 Saída registrada às ${hora}. Bom descanso!`
    });
  }

  if (pathname === '/api/aluno/resumo' && method === 'GET') {
    if (soAluno()) return done(STATUS.FORBIDDEN, { error: 'Acesso restrito ao aluno autenticado.' });
    const member = await db.getMemberById(session.memberId);
    if (!member || String(member.academyId) !== String(session.academyId)) {
      return done(STATUS.FORBIDDEN, { error: 'Aluno não pertence a esta academia.' });
    }
    return done(STATUS.OK, await db.getResumoAluno(member.id));
  }

  if (pathname === '/api/aluno/dashboard' && method === 'GET') {
    if (soAluno()) return done(STATUS.FORBIDDEN, { error: 'Acesso restrito ao aluno autenticado.' });
    const member = await db.getMemberById(session.memberId);
    if (!member || String(member.academyId) !== String(session.academyId)) {
      return done(STATUS.FORBIDDEN, { error: 'Acesso negado.' });
    }
    const [resumo, avisos] = await Promise.all([
      db.getResumoAluno(member.id),
      db.getAnnouncements(session.academyId).catch(() => [])
    ]);
    return done(STATUS.OK, {
      aluno: { id: member.id, name: member.name, plan: member.plan, status: member.status },
      academyName: session.academyName,
      stats: {
        minutosHoje: resumo.minutosHoje,
        metaMinutos: resumo.metaMinutos,
        streak: resumo.streak,
        totalTreinos: resumo.totalTreinos,
        totalPresencas: resumo.totalPresencas,
        presenteHoje: resumo.presenteHoje,
        xp: resumo.xp
      },
      treinosHoje: resumo.treinosHoje,
      diasAtivos: resumo.diasAtivos || [],
      presenca: resumo.presenca || { presente: false, desde: null },
      avisos: (avisos || []).slice(0, 20)
    });
  }

  if (pathname === '/api/aluno/perfil' && (method === 'GET' || method === 'PUT')) {
    if (soAluno()) return done(STATUS.FORBIDDEN, { error: 'Acesso restrito ao aluno autenticado.' });
    try {
      if (method === 'GET') {
        const perfil = await db.getPerfilAluno(session.academyId, session.memberId);
        if (!perfil) return done(STATUS.NOT_FOUND, { error: 'Perfil não encontrado.' });
        return done(STATUS.OK, perfil);
      }
      const payload = await parseBody(req);
      const atualizado = await db.updatePerfilAluno(session.academyId, session.memberId, payload);
      if (!atualizado) return done(STATUS.NOT_FOUND, { error: 'Perfil não encontrado.' });
      return done(STATUS.OK, atualizado);
    } catch (err) {
      if (err.validation) return done(STATUS.BAD_REQUEST, { error: err.message });
      if (err.expose) return done(err.statusCode || STATUS.SERVER_ERROR, { error: err.message });
      console.error('[aluno/perfil]', err.message);
      return done(STATUS.SERVER_ERROR, { error: 'Não foi possível atualizar seu perfil agora.' });
    }
  }

  if (pathname === '/api/aluno/treinos' && method === 'GET') {
    if (soAluno()) return done(STATUS.FORBIDDEN, { error: 'Acesso restrito ao aluno autenticado.' });
    const member = await db.getMemberById(session.memberId);
    if (!member || String(member.academyId) !== String(session.academyId)) {
      return done(STATUS.FORBIDDEN, { error: 'Acesso negado.' });
    }
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const limit = urlObj.searchParams.get('limit') || '30';
    return done(STATUS.OK, await db.getTreinosAluno(member.id, limit));
  }

  if (pathname === '/api/aluno/fichas' && (method === 'GET' || method === 'PUT')) {
    if (soAluno()) return done(STATUS.FORBIDDEN, { error: 'Acesso restrito ao aluno autenticado.' });
    const member = await db.getMemberById(session.memberId);
    if (!member || String(member.academyId) !== String(session.academyId)) {
      return done(STATUS.FORBIDDEN, { error: 'Acesso negado.' });
    }
    try {
      if (method === 'GET') {
        return done(STATUS.OK, (await db.getFichasAluno(member.id)) || { fichas: null });
      }
      const payload = await parseBody(req);
      if (!payload || typeof payload.fichas !== 'object') {
        return done(STATUS.BAD_REQUEST, { error: 'Fichas inválidas.' });
      }
      return done(STATUS.OK, await db.salvarFichasAluno({
        academyId: session.academyId,
        alunoId: member.id,
        fichas: payload.fichas,
        ativa: payload.ativa
      }));
    } catch (err) {
      if (err.expose) return done(err.statusCode || STATUS.SERVER_ERROR, { error: err.message });
      console.error('[aluno/fichas]', err.message);
      return done(STATUS.SERVER_ERROR, { error: 'Não foi possível processar as fichas agora.' });
    }
  }

  if (pathname === '/api/aluno/treinos' && method === 'POST') {
    if (soAluno()) return done(STATUS.FORBIDDEN, { error: 'Acesso restrito ao aluno autenticado.' });
    const payload = await parseBody(req);
    const member = await db.getMemberById(session.memberId);
    if (!member || String(member.academyId) !== String(session.academyId)) {
      return done(STATUS.NOT_FOUND, { error: 'Cadastro de aluno não encontrado.' });
    }

    try {
      const treino = await db.registrarTreino({
        academyId: session.academyId,
        alunoId: member.id,
        alunoNome: member.name,
        tipo: payload.tipo || 'Musculação',
        minutos: payload.minutos !== undefined && payload.minutos !== null ? payload.minutos : 45,
        exercicios: payload.exercicios,
        dataHora: payload.dataHora
      });

      let saida = null;
      if (payload.finalizarSaida !== false && typeof db.registrarSaidaCatraca === 'function') {
        try {
          const aberta = typeof db.temEntradaAberta === 'function' ? await db.temEntradaAberta(member.id) : false;
          if (aberta) {
            saida = await db.registrarSaidaCatraca({
              academyId: session.academyId,
              alunoId: member.id,
              alunoNome: member.name,
              metodo: 'finalizar-treino'
            });
          }
        } catch (_) { saida = null; }
      }

      const resumo = await db.getResumoAluno(member.id);
      return done(STATUS.CREATED, { treino, saida, resumo });
    } catch (err) {
      if (err.validation) return done(STATUS.BAD_REQUEST, { error: err.message });
      if (err.expose) return done(err.statusCode || STATUS.SERVER_ERROR, { error: err.message });
      console.error('[aluno/treinos]', err.message);
      return done(STATUS.SERVER_ERROR, { error: 'Não foi possível registrar o treino agora.' });
    }
  }

  return false;
}

module.exports = { handle };
