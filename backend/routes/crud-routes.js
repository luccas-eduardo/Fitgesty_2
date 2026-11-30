/*
  =============================================================================
  FitGesty — CRUD isolado por academia: alunos (members), tarefas e avisos
  Matriz de permissões:
    admin        -> leitura, criação, edição e exclusão
    funcionario  -> leitura (alunos, tarefas, avisos) e edição de TAREFAS; NÃO cria, exclui nem edita aluno
    aluno        -> somente leitura dos avisos da própria academia
    superadmin   -> sem academia na sessão: 403 (não consulta dados de tenants)
  Todo acesso por id valida que o registro pertence à academia da sessão.
  =============================================================================
*/

const db = require('../db');
const { STATUS, send, parseBody } = require('../http-utils');
const { createRateLimiter } = require('../security');

// Trocas de e-mail de aluno por admin: reduz a enumeração de e-mails de outras academias (o e-mail de
// login é único no sistema todo, então o conflito em si não some; só fica caro de varrer).
const TROCAS_EMAIL_MAX = 10;
const CADASTROS_EMAIL_MAX = 30;
const TROCAS_EMAIL_JANELA_MS = 60 * 60 * 1000;
const limiteTrocaEmail = createRateLimiter({ max: TROCAS_EMAIL_MAX, windowMs: TROCAS_EMAIL_JANELA_MS });
const limiteCadastroEmail = createRateLimiter({ max: CADASTROS_EMAIL_MAX, windowMs: TROCAS_EMAIL_JANELA_MS });
const resetLimiteTrocaEmail = () => { limiteTrocaEmail.reset(); limiteCadastroEmail.reset(); };

function checarLimiteEmail(res, req, limiter, chave) {
  const bloqueio = limiter.peek(chave);
  if (bloqueio.blocked) {
    send(res, STATUS.TOO_MANY_REQUESTS, {
      error: 'Muitas trocas de e-mail em pouco tempo. Tente novamente mais tarde.',
      retryAfterSec: bloqueio.retryAfterSec
    }, { 'Retry-After': String(bloqueio.retryAfterSec) }, req);
    return true;
  }
  limiter.record(chave);
  return false;
}

// Data de vencimento do plano do aluno: vazia (sem data) ou AAAA-MM-DD válida.
const dataIsoValida = (v) => v === undefined || v === null || v === ''
  || (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) && dataExiste(String(v)));
// Round-trip: Date.parse normaliza 2026-02-31 para março; só vale se a data volta idêntica.
function dataExiste(v) {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
const MSG_DATA_VENCIMENTO = 'Data de vencimento inválida. Use o formato AAAA-MM-DD.';
const COLLECTION_RE = /^\/api\/(members|tasks|announcements)(?:\/([^/]+))?\/?$/;

// Dados de demonstração (só alcançáveis com token isDemo, que exige ALLOW_DEMO_LOGIN=1).
const DEMO_STATE = {
  members: [
    { id: 'demo-m1', name: 'Carlos Demonstração', email: 'carlos.demo@example.com', phone: '(00) 90000-0001', plan: 'Premium Inclusivo', status: 'Ativo', accessibilityNeeds: 'Nenhuma informada' },
    { id: 'demo-m2', name: 'Ana Exemplo', email: 'ana.demo@example.com', phone: '(00) 90000-0002', plan: 'Mensal', status: 'Ativo', accessibilityNeeds: 'Alto contraste' }
  ],
  tasks: [
    { id: 'demo-t1', title: 'Revisar equipamentos da sala cardio', responsible: 'Equipe Demo', priority: 'Alta', status: 'Pendente', dueDate: '2026-12-01' }
  ],
  announcements: [
    { id: 'demo-a1', title: 'Bem-vindo ao Modo Demonstração!', audience: 'Todos', message: 'Ambiente de testes isolado. Fale com nosso consultor na página inicial para contratar o FitGesty para sua academia.', createdAt: new Date().toISOString() }
  ]
};

async function handle({ req, res, pathname, method, searchParams, session, isDemo }) {
  const match = pathname.match(COLLECTION_RE);
  if (!match) return false;
  const collection = match[1];
  const id = match[2] || null;
  const done = (status, payload) => { send(res, status, payload, {}, req); return true; };

  if (session.role === 'aluno') {
    if (collection === 'announcements' && method === 'GET' && !id) {
      if (!session.academyId) return done(STATUS.FORBIDDEN, { error: 'Academia não vinculada à sessão.' });
      return done(STATUS.OK, await db.getAnnouncements(session.academyId));
    }
    return done(STATUS.FORBIDDEN, { error: 'Acesso restrito à gestão da academia.' });
  }

  if (isDemo) {
    if (method === 'GET') return done(STATUS.OK, DEMO_STATE[collection] || []);
    return done(STATUS.FORBIDDEN, { error: 'Modo Demonstração: Contrate o FitGesty para salvar alterações reais.' });
  }

  if (session.role !== 'admin' && session.role !== 'funcionario') {
    return done(STATUS.FORBIDDEN, { error: 'Acesso restrito à gestão da academia.' });
  }
  const academyId = session.academyId ? String(session.academyId) : null;
  if (!academyId) return done(STATUS.FORBIDDEN, { error: 'Academia não vinculada à sessão.' });
  const isAdmin = session.role === 'admin';
  const soGestor = () => done(STATUS.FORBIDDEN, { error: 'Ação restrita ao gestor da academia.' });

  if (method === 'GET' && !id) {
    if (collection === 'members') return done(STATUS.OK, await db.getMembers(academyId, searchParams.get('q') || ''));
    if (collection === 'tasks') return done(STATUS.OK, typeof db.getTasks === 'function' ? await db.getTasks(academyId) : []);
    return done(STATUS.OK, await db.getAnnouncements(academyId));
  }

  if (method === 'POST' && !id) {
    if (!isAdmin) return soGestor();
    const payload = await parseBody(req);
    if (collection === 'members' && (!String(payload.name || '').trim() || !String(payload.email || '').trim())) {
      return done(STATUS.BAD_REQUEST, { error: 'Informe nome e e-mail do aluno.' });
    }
    if (collection === 'members' && !dataIsoValida(payload.planEndDate)) return done(STATUS.BAD_REQUEST, { error: MSG_DATA_VENCIMENTO });
    if (collection === 'members' && checarLimiteEmail(res, req, limiteCadastroEmail, String(session.userId || academyId))) {
      return true;
    }
    try {
      let created = null;
      if (collection === 'members') created = await db.insertMemberWithLogin(academyId, payload, session.userId);
      if (collection === 'tasks' && typeof db.insertTask === 'function') created = await db.insertTask(academyId, payload);
      if (collection === 'announcements') created = await db.insertAnnouncement(academyId, payload);
      return done(STATUS.CREATED, created);
    } catch (err) {
      if (err.statusCode === 409) return done(STATUS.CONFLICT, { error: err.message });
      if (err.validation) return done(STATUS.BAD_REQUEST, { error: err.message });
      if (err.code === '23505' || (err.message && err.message.includes('duplicate'))) {
        return done(STATUS.CONFLICT, { error: 'Este e-mail não pode ser usado. Escolha outro.' });
      }
      console.error(`[${collection}] erro ao criar:`, err.message);
      return done(STATUS.SERVER_ERROR, { error: 'Não foi possível salvar agora. Tente novamente.' });
    }
  }

  if (method === 'PUT' && id) {
    const payload = await parseBody(req);
    let updated = null;
    if (collection === 'members') {
      if (!isAdmin) return soGestor();
      const existing = await db.getMemberById(id);
      if (!existing || String(existing.academyId) !== academyId) {
        return done(STATUS.FORBIDDEN, { error: 'Registro não pertence à sua academia.' });
      }
      if (!dataIsoValida(payload.planEndDate)) return done(STATUS.BAD_REQUEST, { error: MSG_DATA_VENCIMENTO });
      if (payload.email !== undefined
        && String(payload.email || '').trim().toLowerCase() !== String(existing.email || '').trim().toLowerCase()) {
        if (checarLimiteEmail(res, req, limiteTrocaEmail, String(session.userId || academyId))) return true;
      }
      const camposPermitidos = {};
      if (payload.name !== undefined) camposPermitidos.name = payload.name;
      if (payload.email !== undefined) camposPermitidos.email = payload.email;
      if (payload.phone !== undefined) camposPermitidos.phone = payload.phone;
      if (payload.plan !== undefined) camposPermitidos.plan = payload.plan;
      if (payload.planEndDate !== undefined) camposPermitidos.planEndDate = payload.planEndDate;
      if (payload.status !== undefined) camposPermitidos.status = payload.status;
      if (payload.accessibilityNeeds !== undefined) camposPermitidos.accessibilityNeeds = payload.accessibilityNeeds;
      if (payload.accessibilityConsent !== undefined) camposPermitidos.accessibilityConsent = payload.accessibilityConsent;
      if (payload.password !== undefined) camposPermitidos.password = payload.password;
      try {
        // O academy_id de um aluno é imutável (nenhuma rota o altera), então a checagem acima basta.
        updated = await db.updateMember(id, camposPermitidos, session.userId);
      } catch (err) {
        if (err.statusCode === 409) return done(STATUS.CONFLICT, { error: err.message });
        if (err.validation) return done(STATUS.BAD_REQUEST, { error: err.message });
        console.error('[members PUT]', err.message);
        return done(STATUS.SERVER_ERROR, { error: 'Não foi possível atualizar o aluno agora.' });
      }
    }
    if (collection === 'tasks' && typeof db.updateTask === 'function') updated = await db.updateTask(academyId, id, payload);
    return updated ? done(STATUS.OK, updated) : done(STATUS.NOT_FOUND, { error: 'Não encontrado' });
  }

  if (method === 'DELETE' && id) {
    if (!isAdmin) return soGestor();
    if (collection === 'members') {
      const existing = await db.getMemberById(id);
      if (!existing || String(existing.academyId) !== academyId) {
        return done(STATUS.FORBIDDEN, { error: 'Registro não pertence à sua academia.' });
      }
      return done(STATUS.OK, await db.deleteMember(id));
    }
    if (collection === 'tasks' && typeof db.deleteTask === 'function') return done(STATUS.OK, await db.deleteTask(academyId, id));
    if (collection === 'announcements') return done(STATUS.OK, await db.deleteAnnouncement(academyId, id));
  }

  return done(STATUS.METHOD_NOT_ALLOWED, { error: 'Método não permitido' });
}

module.exports = { handle, resetLimiteTrocaEmail };
