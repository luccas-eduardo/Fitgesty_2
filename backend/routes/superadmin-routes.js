/*
  =============================================================================
  FitGesty — Rotas exclusivas do Login Mestre (superadmin)
  Gestão de academias clientes, administradores e leads comerciais.
  Escopo global (não pertence a uma academia): só o role 'superadmin' real
  (nunca token de demonstração) entra aqui.
  =============================================================================
*/

const db = require('../db');
const { LEAD_STATUSES, normalizeOptionalPhone, validateCityState } = require('../captacao-validation');
const { SENHA_MIN } = require('../db-core');
const { STATUS, send, sendOperationError, parseBody, clearAcademyStatusCache } = require('../http-utils');
const { validatePlanos, validateDespesas } = require('../plataforma-validation');
const { PRIVACIDADE_STATUS } = require('../privacidade-validation');

const ACADEMY_STATUSES = ['Ativa', 'Suspensa'];
const ACADEMY_PLANS = ['Starter', 'Pro', 'Enterprise'];
const PLANOS_SAAS_PADRAO = [
  { id: 'Starter', nome: 'Starter (1 unidade)', preco: 149 },
  { id: 'Pro', nome: 'Pro (Completo)', preco: 299 },
  { id: 'Enterprise', nome: 'Enterprise Multi-Unidade', preco: 499 }
];

async function handle({ req, res, pathname, method, session, isDemo }) {
  const isSuper = session.role === 'superadmin' && !isDemo;
  // Responde 403 e sinaliza "rota tratada" (true) para o despachante.
  const restrito = (msg = 'Acesso restrito ao Login Mestre.') => {
    send(res, STATUS.FORBIDDEN, { error: msg }, {}, req);
    return true;
  };

  if (pathname === '/api/superadmin/academies' && method === 'GET') {
    if (!isSuper) return restrito();
    send(res, STATUS.OK, await db.getAcademies(), {}, req);
    return true;
  }

  if (pathname === '/api/superadmin/academies' && method === 'POST') {
    if (!isSuper) return restrito();
    const { academyName, ownerName, ownerEmail, ownerPhone, password, plan, cidade, uf } = await parseBody(req);
    if (!academyName || !ownerName || !ownerEmail || !password) {
      send(res, STATUS.BAD_REQUEST, { error: 'Preencha nome da academia, proprietário, e-mail e senha.' }, {}, req);
      return true;
    }
    if (String(password).trim().length < SENHA_MIN) {
      send(res, STATUS.BAD_REQUEST, { error: `A senha deve ter ao menos ${SENHA_MIN} caracteres.` }, {}, req);
      return true;
    }
    if (plan !== undefined && !ACADEMY_PLANS.includes(plan)) {
      send(res, STATUS.BAD_REQUEST, { error: 'Plano inválido. Use: ' + ACADEMY_PLANS.join(', ') + '.' }, {}, req);
      return true;
    }
    const cleanEmail = String(ownerEmail).trim().toLowerCase();
    const emailValido = /^[^\s@<>()[\]\\,;:"'%*]+@[^\s@<>()[\]\\,;:"'%*_]+\.[^\s@]{2,}$/.test(cleanEmail)
      && !/^_|_$|_@/.test(cleanEmail);
    if (!emailValido) {
      send(res, STATUS.BAD_REQUEST, { error: 'E-mail do responsável inválido.' }, {}, req);
      return true;
    }
    const tel = normalizeOptionalPhone(ownerPhone);
    if (tel.error) {
      send(res, STATUS.BAD_REQUEST, { error: tel.error }, {}, req);
      return true;
    }
    const loc = validateCityState({ cidade, uf });
    if (loc.error) {
      send(res, STATUS.BAD_REQUEST, { error: loc.error }, {}, req);
      return true;
    }
    try {
      const created = await db.createAcademyWithAdmin({
        academyName, ownerName, ownerEmail: cleanEmail, ownerPhone: tel.value, password, plan,
        cidade: loc.value.cidade, uf: loc.value.uf
      });
      send(res, STATUS.CREATED, created, {}, req);
    } catch (err) {
      if (err.statusCode === 409) {
        send(res, STATUS.CONFLICT, { error: err.message }, {}, req);
      } else {
        sendOperationError(res, STATUS.SERVER_ERROR, err, req, 'superadmin/academias');
      }
    }
    return true;
  }

  const academyMatch = pathname.match(/^\/api\/superadmin\/academies\/([^/]+)$/);
  if (academyMatch && method === 'PUT') {
    if (!isSuper) return restrito('Acesso restrito.');
    const body = await parseBody(req);
    const patch = {};
    if (body.status !== undefined) {
      if (!ACADEMY_STATUSES.includes(body.status)) {
        send(res, STATUS.BAD_REQUEST, { error: `Status inválido. Use: ${ACADEMY_STATUSES.join(', ')}.` }, {}, req);
        return true;
      }
      patch.status = body.status;
    }
    if (body.plan !== undefined) {
      if (!ACADEMY_PLANS.includes(body.plan)) {
        send(res, STATUS.BAD_REQUEST, { error: 'Plano inválido. Use: ' + ACADEMY_PLANS.join(', ') + '.' }, {}, req);
        return true;
      }
      patch.plan = body.plan;
    }
    if (body.cidade !== undefined || body.uf !== undefined) {
      const loc = validateCityState({ cidade: body.cidade, uf: body.uf });
      if (loc.error) {
        send(res, STATUS.BAD_REQUEST, { error: loc.error }, {}, req);
        return true;
      }
      if (loc.value.cidade !== undefined) patch.cidade = loc.value.cidade;
      if (loc.value.uf !== undefined) patch.uf = loc.value.uf;
    }
    if (body.ownerPhone !== undefined) {
      const tel = normalizeOptionalPhone(body.ownerPhone);
      if (tel.error) {
        send(res, STATUS.BAD_REQUEST, { error: tel.error }, {}, req);
        return true;
      }
      patch.ownerPhone = tel.value;
    }
    if (!Object.keys(patch).length) {
      send(res, STATUS.BAD_REQUEST, { error: 'Informe ao menos status, plano, cidade, UF ou telefone para atualizar.' }, {}, req);
      return true;
    }
    const updated = await db.updateAcademy(academyMatch[1], patch);
    // Suspensão/ativação vale já: o cache de status (30 s) não pode manter a decisão antiga.
    clearAcademyStatusCache();
    if (!updated) {
      send(res, STATUS.NOT_FOUND, { error: 'Academia não encontrada.' }, {}, req);
      return true;
    }
    send(res, STATUS.OK, updated, {}, req);
    return true;
  }
  if (academyMatch && method === 'DELETE') {
    if (!isSuper) return restrito('Acesso restrito.');
    const removida = await db.deleteAcademy(academyMatch[1]);
    clearAcademyStatusCache();
    if (!removida) {
      send(res, STATUS.NOT_FOUND, { error: 'Academia não encontrada.' }, {}, req);
      return true;
    }
    send(res, STATUS.OK, removida, {}, req);
    return true;
  }

  if (pathname === '/api/superadmin/admins' && method === 'POST') {
    if (!isSuper) return restrito();
    const { academyId, name, email, password } = await parseBody(req);
    if (!academyId || !email || !password) {
      send(res, STATUS.BAD_REQUEST, { error: 'Informe academia, e-mail e nova senha.' }, {}, req);
      return true;
    }
    if (String(password).trim().length < SENHA_MIN) {
      send(res, STATUS.BAD_REQUEST, { error: `A senha deve ter ao menos ${SENHA_MIN} caracteres.` }, {}, req);
      return true;
    }
    try {
      // Evita admin órfão: a academia precisa existir.
      const academia = await db.getAcademyById(academyId);
      if (!academia) {
        send(res, STATUS.NOT_FOUND, { error: 'Academia não encontrada.' }, {}, req);
        return true;
      }
      const admin = await db.upsertAcademyAdmin({ academyId, name: name || 'Gestor', email, password });
      // Nunca devolve a linha crua: o hash de senha não sai do servidor.
      send(res, STATUS.OK, {
        id: admin.id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        academyId: admin.academy_id || admin.academyId || academyId
      }, {}, req);
    } catch (err) {
      sendOperationError(res, STATUS.SERVER_ERROR, err, req, 'superadmin/admins');
    }
    return true;
  }

  // Leads comerciais pertencem ao dono do software: demais perfis recebem lista vazia (UI do admin tolera).
  if (pathname === '/api/leads' && method === 'GET') {
    send(res, STATUS.OK, isSuper ? await db.getLeads() : [], {}, req);
    return true;
  }

  if (pathname === '/api/superadmin/plataforma' && method === 'GET') {
    if (!isSuper) return restrito('Acesso restrito.');
    const [planos, despesas] = await Promise.all([
      db.getPlataformaValor('planos_saas'),
      db.getPlataformaValor('despesas_plataforma')
    ]);
    send(res, STATUS.OK, { planos, despesas }, {}, req);
    return true;
  }

  if (pathname === '/api/superadmin/plataforma/planos' && method === 'PUT') {
    if (!isSuper) return restrito('Acesso restrito.');
    const body = await parseBody(req);
    const valida = validatePlanos(body.planos);
    if (valida.error) {
      send(res, STATUS.BAD_REQUEST, { error: valida.error }, {}, req);
      return true;
    }
    await db.setPlataformaValor('planos_saas', valida.value);
    send(res, STATUS.OK, { planos: valida.value }, {}, req);
    return true;
  }

  if (pathname === '/api/superadmin/plataforma/despesas' && method === 'PUT') {
    if (!isSuper) return restrito('Acesso restrito.');
    const body = await parseBody(req);
    const valida = validateDespesas(body.despesas);
    if (valida.error) {
      send(res, STATUS.BAD_REQUEST, { error: valida.error }, {}, req);
      return true;
    }
    await db.setPlataformaValor('despesas_plataforma', valida.value);
    send(res, STATUS.OK, { despesas: valida.value }, {}, req);
    return true;
  }

  // Resumo financeiro da plataforma (receita das academias ativas, despesas e lucro).
  if (pathname === '/api/superadmin/resumo' && method === 'GET') {
    if (!isSuper) return restrito('Acesso restrito.');
    const [academias, planos, despesas] = await Promise.all([
      db.getAcademies(),
      db.getPlataformaValor('planos_saas'),
      db.getPlataformaValor('despesas_plataforma')
    ]);
    const tabela = Array.isArray(planos) && planos.length ? planos : PLANOS_SAAS_PADRAO;
    const precoDoPlano = (plano) => {
      const p = tabela.find(x => x.id === plano || x.nome === plano);
      return p ? Number(p.preco || 0) : 0;
    };
    const ativas = (academias || []).filter(a => a.status === 'Ativa');
    const receitaMensal = ativas.reduce((soma, a) => soma + precoDoPlano(a.plan), 0);
    const totalDespesas = (Array.isArray(despesas) ? despesas : []).reduce((soma, d) => soma + Number(d.valor || 0), 0);
    send(res, STATUS.OK, {
      receitaMensal,
      totalDespesas,
      lucro: receitaMensal - totalDespesas,
      academiasAtivas: ativas.length,
      totalAcademias: (academias || []).length
    }, {}, req);
    return true;
  }

  // Alunos interessados de cada academia (superadmin tem acesso completo, sem restrição de plano).
  const alunosSa = pathname.match(/^\/api\/superadmin\/academies\/([^/]+)\/alunos(?:\/([^/]+))?$/);
  if (alunosSa) {
    if (!isSuper) return restrito('Acesso restrito.');
    const [, academiaIdSa, leadIdSa] = alunosSa;
    if (!leadIdSa && method === 'GET') {
      send(res, STATUS.OK, await db.getStudentLeadsByAcademy(academiaIdSa), {}, req);
      return true;
    }
    if (leadIdSa && method === 'PUT') {
      const { status } = await parseBody(req);
      if (!LEAD_STATUSES.includes(status)) {
        send(res, STATUS.BAD_REQUEST, { error: 'Status inválido. Use: ' + LEAD_STATUSES.join(', ') + '.' }, {}, req);
        return true;
      }
      const atualizado = await db.updateStudentLeadStatus(academiaIdSa, leadIdSa, status);
      if (!atualizado) {
        send(res, STATUS.NOT_FOUND, { error: 'Interessado não encontrado.' }, {}, req);
        return true;
      }
      send(res, STATUS.OK, atualizado, {}, req);
      return true;
    }
    if (leadIdSa && method === 'DELETE') {
      const removido = await db.deleteStudentLead(academiaIdSa, leadIdSa);
      if (!removido) {
        send(res, STATUS.NOT_FOUND, { error: 'Interessado não encontrado.' }, {}, req);
        return true;
      }
      send(res, STATUS.OK, { ok: true }, {}, req);
      return true;
    }
  }

  // Pedidos de privacidade (LGPD): só o superadmin lê e atualiza.
  if (pathname === '/api/superadmin/privacidade/pedidos' && method === 'GET') {
    if (!isSuper) return restrito('Acesso restrito.');
    send(res, STATUS.OK, await db.getPedidosPrivacidade(), {}, req);
    return true;
  }
  const pedidoPriv = pathname.match(/^\/api\/superadmin\/privacidade\/pedidos\/([^/]+)$/);
  if (pedidoPriv && method === 'PUT') {
    if (!isSuper) return restrito('Acesso restrito.');
    const { status } = await parseBody(req);
    if (!PRIVACIDADE_STATUS.includes(status)) {
      send(res, STATUS.BAD_REQUEST, { error: 'Status inválido. Use: ' + PRIVACIDADE_STATUS.join(', ') + '.' }, {}, req);
      return true;
    }
    const atualizado = await db.updatePedidoPrivacidadeStatus(pedidoPriv[1], status);
    if (!atualizado) {
      send(res, STATUS.NOT_FOUND, { error: 'Pedido não encontrado.' }, {}, req);
      return true;
    }
    send(res, STATUS.OK, atualizado, {}, req);
    return true;
  }
  if (pedidoPriv && method === 'DELETE') {
    if (!isSuper) return restrito('Acesso restrito.');
    const removido = await db.deletePedidoPrivacidade(pedidoPriv[1]);
    if (!removido) {
      send(res, STATUS.NOT_FOUND, { error: 'Pedido não encontrado.' }, {}, req);
      return true;
    }
    send(res, STATUS.OK, { ok: true }, {}, req);
    return true;
  }

  const leadRemover = pathname.match(/^\/api\/leads\/([^/]+)$/);
  if (leadRemover && method === 'DELETE') {
    if (!isSuper) return restrito('Acesso restrito.');
    const removido = await db.deleteLead(leadRemover[1]);
    if (!removido) {
      send(res, STATUS.NOT_FOUND, { error: 'Lead não encontrado.' }, {}, req);
      return true;
    }
    send(res, STATUS.OK, { ok: true }, {}, req);
    return true;
  }
  const isLeadUpdate = pathname.match(/^\/api\/leads\/([^/]+)$/);
  if (isLeadUpdate && method === 'PUT') {
    if (!isSuper) return restrito('Acesso negado.');
    const { status } = await parseBody(req);
    if (!LEAD_STATUSES.includes(status)) {
      send(res, STATUS.BAD_REQUEST, { error: `Status inválido. Use: ${LEAD_STATUSES.join(', ')}.` }, {}, req);
      return true;
    }
    const atualizado = await db.updateLeadStatus(isLeadUpdate[1], status);
    if (!atualizado) {
      send(res, STATUS.NOT_FOUND, { error: 'Lead não encontrado.' }, {}, req);
      return true;
    }
    send(res, STATUS.OK, atualizado, {}, req);
    return true;
  }

  return false;
}

module.exports = { handle };
