/*
  =============================================================================
  FitGesty — Camada de Persistência Cloud Multi-Tenant (Supabase PostgreSQL)
  Hierarquia SaaS: Super Admin (Dono do Software) -> Admin (Academia) -> Aluno
  =============================================================================
*/

const crypto = require('node:crypto');
const { normalizeOptionalPhone } = require('./captacao-validation');
const {
  SUPABASE_URL, SUPABASE_KEY, LOCAL_DB, TZ_APP,
  hashPassword, verifyPassword, sbFetch, isInvalidUuid, colAusente, orFallback, erroValidacao
} = require('./db-core');
const { mapMember, getMembers, getMemberById } = require('./db-membros');
const presenca = require('./db-presenca');
const financeiro = require('./db-financeiro');
const treinos = require('./db-treinos');
const leads = require('./db-leads');

const {
  isPlanoVencido, temEntradaAberta, registrarEntradaApp, registrarPresencaBiometrica,
  registrarSaidaCatraca, getStatusPresenca, getEstatisticasCatraca
} = presenca;
const {
  normalizarPlanos, listarDespesas, inserirDespesa, excluirDespesa, getFinanceiroResumo,
  salvarFinanceiroConfig, calcularVencimentoAluno, getPerfilAluno, updatePerfilAluno
} = financeiro;
const {
  registrarTreino, getTreinosAluno, getTreinosAcademia, getResumoAluno,
  getFichasAluno, salvarFichasAluno
} = treinos;
const {
  insertLead, getPlataformaValor, setPlataformaValor, insertPedidoPrivacidade,
  getPedidosPrivacidade, updatePedidoPrivacidadeStatus, deletePedidoPrivacidade,
  deleteLead, deleteStudentLead, getLeads, updateLeadStatus,
  searchActiveProAcademiesByCity, insertStudentLead, getStudentLeadsByAcademy,
  updateStudentLeadStatus
} = leads;

function mapUser(row) {
  if (Array.isArray(row)) row = row[0];
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash || row.password || null,
    role: row.role,
    academyId: row.academy_id || null,
    memberId: row.member_id || null,
    createdAt: row.created_at
  };
}

function mapEquipamento(row) {
  if (!row) return null;
  return {
    id: row.id,
    academyId: row.academy_id,
    name: row.nome,
    category: row.categoria,
    quantity: Number(row.quantidade || 1),
    status: row.situacao,
    notes: row.observacao || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at
  };
}

function mapAnnouncement(row) {
  if (!row) return null;
  return {
    id: row.id,
    academyId: row.academy_id,
    title: row.title,
    audience: row.audience,
    message: row.message,
    createdAt: row.created_at
  };
}

// ── INICIALIZAÇÃO DO LOGIN MESTRE (SUPER ADMIN) ───────────────────────────
async function initDb() {
  if (LOCAL_DB) console.warn('⚠ MODO BANCO LOCAL (db.json) — não usar em produção');
  else if (!SUPABASE_URL || !SUPABASE_KEY) return;
  const masterEmail = (process.env.SUPER_ADMIN_EMAIL || 'mestre@fitgesty.com').trim().toLowerCase();
  const masterPass = process.env.SUPER_ADMIN_PASSWORD || 'mestre123';

  try {
    const existingMaster = await getUserByEmail(masterEmail);
    if (!existingMaster) {
      await sbFetch('users', {
        method: 'POST',
        single: true,
        body: {
          id: crypto.randomUUID(),
          name: 'Dono FitGesty (Login Mestre)',
          email: masterEmail,
          password_hash: hashPassword(masterPass),
          role: 'superadmin',
          created_at: new Date().toISOString()
        }
      });
      console.log('✓ Login Mestre configurado');
    }
  } catch (err) {
    console.error('Erro ao inicializar Login Mestre:', err.message);
  }
}

// ── GESTÃO DE ACADEMIAS CLIENTES & ADMINS (EXCLUSIVO LOGIN MESTRE) ────────
async function getAcademies() {
  return (await sbFetch('academies', { query: 'order=created_at.desc' })) || [];
}

async function getAcademyById(id) {
  if (!id) return null;
  try {
    return await sbFetch('academies', { query: `id=eq.${encodeURIComponent(id)}&limit=1`, single: true });
  } catch (err) {
    if (isInvalidUuid(err)) return null;
    throw err;
  }
}

async function createAcademyWithAdmin({ academyName, ownerName, ownerEmail, ownerPhone, password, plan = 'Pro', cidade, uf }) {
  const cleanEmail = String(ownerEmail).trim().toLowerCase();
  const cleanPassword = String(password).trim();
  const academyId = crypto.randomUUID();
  const now = new Date().toISOString();

  const existingUser = await getUserByEmail(cleanEmail);
  const existingAcad = await sbFetch('academies', {
    query: `owner_email=eq.${encodeURIComponent(cleanEmail)}&limit=1`,
    single: true
  });
  if (existingUser || existingAcad) {
    throw Object.assign(new Error('Já existe uma academia ou usuário cadastrado com este e-mail.'), { statusCode: 409 });
  }

  const academyBody = {
    id: academyId,
    name: String(academyName).trim(),
    owner_name: String(ownerName).trim(),
    owner_email: cleanEmail,
    owner_phone: ownerPhone ? String(ownerPhone).trim() : null,
    plan,
    status: 'Ativa',
    created_at: now
  };
  if (cidade !== undefined) academyBody.cidade = cidade ? String(cidade).trim().slice(0, 80) : null;
  if (uf !== undefined) academyBody.uf = uf ? String(uf).trim().toUpperCase().slice(0, 2) : null;

  let academy;
  try {
    academy = await sbFetch('academies', { method: 'POST', single: true, body: academyBody });
  } catch (err) {
    if (!colAusente(err, 'owner_phone')) throw err;
    const { owner_phone: _ignored, ...semFone } = academyBody;
    academy = await sbFetch('academies', { method: 'POST', single: true, body: semFone });
  }

  try {
    await sbFetch('users', {
      method: 'POST',
      single: true,
      body: {
        id: crypto.randomUUID(),
        name: String(ownerName).trim(),
        email: cleanEmail,
        password_hash: hashPassword(cleanPassword),
        role: 'admin',
        academy_id: academyId,
        created_at: now
      }
    });
  } catch (err) {
    await sbFetch('academies', { method: 'DELETE', query: `id=eq.${encodeURIComponent(academyId)}` });
    throw new Error(`Falha ao criar login do gestor no Supabase: ${err.message}`);
  }

  return academy;
}

async function upsertAcademyAdmin({ academyId, name, email, password }) {
  const cleanEmail = String(email).trim().toLowerCase();
  const cleanPass = String(password).trim();
  const existing = await getUserByEmail(cleanEmail);

  if (existing) {
    return sbFetch('users', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(existing.id)}`,
      single: true,
      body: {
        name: String(name || existing.name).trim(),
        password_hash: hashPassword(cleanPass),
        role: 'admin',
        academy_id: academyId || existing.academyId
      }
    });
  }

  return sbFetch('users', {
    method: 'POST',
    single: true,
    body: {
      id: crypto.randomUUID(),
      name: String(name).trim(),
      email: cleanEmail,
      password_hash: hashPassword(cleanPass),
      role: 'admin',
      academy_id: academyId,
      created_at: new Date().toISOString()
    }
  });
}

async function updateAcademy(id, data = {}) {
  const patch = {};
  if (data.plan !== undefined) patch.plan = data.plan;
  if (data.status !== undefined) patch.status = data.status;
  if (data.cidade !== undefined) patch.cidade = data.cidade ? String(data.cidade).trim().slice(0, 80) : null;
  if (data.uf !== undefined) patch.uf = data.uf ? String(data.uf).trim().toUpperCase().slice(0, 2) : null;
  if (data.ownerPhone !== undefined) patch.owner_phone = data.ownerPhone ? String(data.ownerPhone).trim() : null;
  try {
    return await sbFetch('academies', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(id)}`,
      single: true,
      body: patch
    });
  } catch (err) {
    if (isInvalidUuid(err)) return null;
    if (colAusente(err, 'owner_phone')) {
      const { owner_phone: _ignored, ...semFone } = patch;
      if (!Object.keys(semFone).length) return getAcademyById(id);
      return await sbFetch('academies', {
        method: 'PATCH',
        query: `id=eq.${encodeURIComponent(id)}`,
        single: true,
        body: semFone
      });
    }
    throw err;
  }
}

async function updateAcademyStatus(id, status) {
  return updateAcademy(id, { status });
}

async function deleteAcademy(id) {
  try {
    await sbFetch('users', { method: 'DELETE', query: `academy_id=eq.${encodeURIComponent(id)}` });
    await sbFetch('members', { method: 'DELETE', query: `academy_id=eq.${encodeURIComponent(id)}` });
    await orFallback(sbFetch('despesas', { method: 'DELETE', query: `academy_id=eq.${encodeURIComponent(id)}` }), null);
    await orFallback(sbFetch('equipamentos', { method: 'DELETE', query: `academy_id=eq.${encodeURIComponent(id)}` }), null);
    await orFallback(sbFetch('reservas_equipamentos', { method: 'DELETE', query: `academy_id=eq.${encodeURIComponent(id)}` }), null);
    await orFallback(sbFetch('financeiro_config', { method: 'DELETE', query: `academy_id=eq.${encodeURIComponent(id)}` }), null);
    await orFallback(sbFetch('treinos', { method: 'DELETE', query: `academy_id=eq.${encodeURIComponent(id)}` }), null);
    await orFallback(sbFetch('acessos', { method: 'DELETE', query: `academy_id=eq.${encodeURIComponent(id)}` }), null);
    await orFallback(sbFetch('leads_alunos', { method: 'DELETE', query: `academy_id=eq.${encodeURIComponent(id)}` }), null);
    await sbFetch('announcements', { method: 'DELETE', query: `academy_id=eq.${encodeURIComponent(id)}` });
    await sbFetch('academies', { method: 'DELETE', query: `id=eq.${encodeURIComponent(id)}` });
  } catch (err) {
    if (!isInvalidUuid(err)) throw err;
  }
  return { id };
}

// ── USUÁRIOS & BIOMETRIA ──────────────────────────────────────────────────
async function getUserByEmail(email) {
  const clean = encodeURIComponent(String(email).trim().toLowerCase());
  const row = await sbFetch('users', { query: `email=eq.${clean}&limit=1`, single: true });
  return mapUser(row);
}

async function getUsersByEmail(email) {
  const clean = encodeURIComponent(String(email).trim().toLowerCase());
  const rows = await sbFetch('users', { query: `email=eq.${clean}` });
  return (rows || []).map(mapUser);
}

async function getUserById(id) {
  const row = await sbFetch('users', { query: `id=eq.${encodeURIComponent(id)}&limit=1`, single: true });
  return mapUser(row);
}

// ── MEMBERS (ISOLADOS POR ACADEMIA + CRIAÇÃO DE ACESSO DO ALUNO) ──────────


async function insertMemberWithLogin(academyId, data) {
  const cleanEmail = String(data.email).trim().toLowerCase();

  const dup = await sbFetch('members', {
    query: `academy_id=eq.${encodeURIComponent(academyId)}&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`,
    single: true
  });
  if (dup) {
    const e = new Error(`Este e-mail já está cadastrado nesta academia (aluno: ${dup.name}, status: ${dup.status}).`);
    e.statusCode = 409;
    throw e;
  }

  const memberId = crypto.randomUUID();
  const now = new Date().toISOString();

  const row = await sbFetch('members', {
    method: 'POST',
    single: true,
    body: {
      id: memberId,
      academy_id: academyId,
      name: data.name,
      email: cleanEmail,
      phone: data.phone || '',
      plan: data.plan || 'Mensal',
      plan_end_date: data.planEndDate || null,
      status: data.status || 'Ativo',
      accessibility_needs: data.accessibilityNeeds || 'Nenhuma informada',
      created_at: now
    }
  });

  if (data.password && String(data.password).trim().length >= 4) {
    const existingInAcademy = await sbFetch('users', {
      query: `academy_id=eq.${encodeURIComponent(academyId)}&email=ilike.${encodeURIComponent(cleanEmail)}&role=eq.aluno&limit=1`,
      single: true
    });
    if (!existingInAcademy) {
      await sbFetch('users', {
        method: 'POST',
        single: true,
        body: {
          id: crypto.randomUUID(),
          name: data.name,
          email: cleanEmail,
          password_hash: hashPassword(data.password),
          role: 'aluno',
          academy_id: academyId,
          member_id: memberId,
          created_at: now
        }
      });
    }
  }

  return mapMember(row);
}

const VALID_MEMBER_STATUSES = ['Ativo', 'Pendente', 'Inativo'];

const EMAIL_MEMBER_RE = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@]{2,}$/;

async function updateMember(id, data) {
  const existing = await getMemberById(id);
  if (!existing) return null;

  const patch = { updated_at: new Date().toISOString() };
  const userPatch = {};

  if (data.name !== undefined) {
    const nome = String(data.name || '').trim().slice(0, 120);
    if (nome.length < 2) throw erroValidacao('Informe o nome do aluno (mínimo 2 caracteres).');
    patch.name = nome;
    userPatch.name = nome;
  }
  if (data.email !== undefined) {
    const cleanEmail = String(data.email || '').trim().toLowerCase();
    if (!EMAIL_MEMBER_RE.test(cleanEmail)) throw erroValidacao('Informe um e-mail válido.');
    if (cleanEmail !== String(existing.email || '').trim().toLowerCase()) {
      const dupMember = await sbFetch('members', {
        query: `academy_id=eq.${encodeURIComponent(existing.academyId)}&email=ilike.${encodeURIComponent(cleanEmail)}&limit=1`,
        single: true
      });
      if (dupMember && String(dupMember.id) !== String(id)) {
        throw Object.assign(new Error('Este e-mail já está em uso por outro aluno nesta academia.'), { statusCode: 409 });
      }
      const dupUser = await getUserByEmail(cleanEmail);
      if (dupUser && String(dupUser.memberId || '') !== String(id)) {
        throw Object.assign(new Error('Este e-mail já está cadastrado em outro acesso.'), { statusCode: 409 });
      }
      patch.email = cleanEmail;
      userPatch.email = cleanEmail;
    }
  }
  if (data.phone !== undefined) {
    const tel = normalizeOptionalPhone(String(data.phone ?? ''), 'Telefone / WhatsApp');
    if (tel.error || !tel.value) {
      throw erroValidacao(tel.error || 'Informe um telefone/WhatsApp válido com DDD (10 ou 11 dígitos).');
    }
    patch.phone = tel.value;
  }
  if (data.accessibilityNeeds !== undefined) {
    patch.accessibility_needs = String(data.accessibilityNeeds || '').trim().slice(0, 200) || 'Nenhuma informada';
  }
  if (data.status !== undefined) {
    if (!VALID_MEMBER_STATUSES.includes(data.status)) {
      throw erroValidacao(`Situação inválida. Use: ${VALID_MEMBER_STATUSES.join(', ')}.`);
    }
    patch.status = data.status;
  }
  if (data.plan !== undefined) {
    const cleanPlan = String(data.plan || '').trim().slice(0, 80);
    const cfg = await orFallback(
      sbFetch('financeiro_config', { query: `academy_id=eq.${encodeURIComponent(existing.academyId)}&limit=1`, single: true }),
      null
    );
    const planos = normalizarPlanos(cfg?.planos_lista, cfg || {});
    if (!planos.some(p => p.nome === cleanPlan)) {
      throw erroValidacao('Plano inexistente nesta academia.');
    }
    patch.plan = cleanPlan;
  }
  if (data.planEndDate !== undefined) patch.plan_end_date = data.planEndDate || null;

  if (data.password !== undefined && String(data.password) !== '') {
    const cleanPass = String(data.password).trim();
    if (cleanPass.length < 6) {
      throw erroValidacao('A nova senha deve ter no mínimo 6 caracteres.');
    }
    userPatch.password_hash = hashPassword(cleanPass);
  }

  let linkedUser = null;
  let prevUserSnapshot = null;
  if (Object.keys(userPatch).length > 0) {
    linkedUser = await sbFetch('users', {
      query: `member_id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(existing.academyId)}&limit=1`,
      single: true
    });
    if (linkedUser) {
      prevUserSnapshot = {
        name: linkedUser.name,
        email: linkedUser.email,
        password_hash: linkedUser.password_hash
      };
      await sbFetch('users', {
        method: 'PATCH',
        query: `id=eq.${encodeURIComponent(linkedUser.id)}`,
        single: true,
        body: userPatch
      });
    }
  }

  try {
    const row = await sbFetch('members', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(id)}`,
      single: true,
      body: patch
    });
    return mapMember(row);
  } catch (err) {
    if (linkedUser && prevUserSnapshot) {
      await sbFetch('users', {
        method: 'PATCH',
        query: `id=eq.${encodeURIComponent(linkedUser.id)}`,
        single: true,
        body: prevUserSnapshot
      }).catch(() => {});
    }
    throw err;
  }
}

async function deleteMember(id) {
  await orFallback(sbFetch('treinos', { method: 'DELETE', query: `aluno_id=eq.${encodeURIComponent(id)}` }), null);
  await orFallback(sbFetch('acessos', { method: 'DELETE', query: `aluno_id=eq.${encodeURIComponent(id)}` }), null);
  await sbFetch('users', { method: 'DELETE', query: `member_id=eq.${encodeURIComponent(id)}` });
  await sbFetch('members', { method: 'DELETE', query: `id=eq.${encodeURIComponent(id)}` });
  return { id };
}

// ── EQUIPAMENTOS & RESERVAS (ISOLADOS POR ACADEMIA) ───────────────────────
const EQUIP_SITUACOES = ['Operacional', 'Em manutenção', 'Quebrado', 'Fora de uso'];
const EQUIP_CATEGORIAS = ['Musculação', 'Cardio', 'Funcional', 'Outro'];

async function getEquipamentos(academyId) {
  const q = academyId ? `academy_id=eq.${encodeURIComponent(academyId)}&order=created_at.desc` : 'order=created_at.desc';
  const rows = await sbFetch('equipamentos', { query: q });
  return (rows || []).map(mapEquipamento);
}

async function insertEquipamento(academyId, data) {
  const nome = String(data.name || '').trim();
  if (!nome) throw new Error('Informe o nome do equipamento.');
  const situacao = EQUIP_SITUACOES.includes(data.status) ? data.status : 'Operacional';
  const categoria = EQUIP_CATEGORIAS.includes(data.category) ? data.category : 'Outro';
  const quantidade = Math.max(1, Math.min(500, Math.round(Number(data.quantity) || 1)));

  const row = await sbFetch('equipamentos', {
    method: 'POST',
    single: true,
    body: {
      id: crypto.randomUUID(),
      academy_id: academyId,
      nome,
      categoria,
      quantidade,
      situacao,
      observacao: String(data.notes || '').trim().slice(0, 300),
      created_at: new Date().toISOString()
    }
  });
  return mapEquipamento(row);
}

async function updateEquipamento(academyId, id, data) {
  const patch = { updated_at: new Date().toISOString() };
  if (data.status !== undefined) {
    if (!EQUIP_SITUACOES.includes(data.status)) throw new Error('Situação inválida.');
    patch.situacao = data.status;
  }
  if (data.quantity !== undefined) {
    patch.quantidade = Math.max(1, Math.min(500, Math.round(Number(data.quantity) || 1)));
  }
  if (data.notes !== undefined) patch.observacao = String(data.notes).trim().slice(0, 300);
  const row = await sbFetch('equipamentos', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}`,
    single: true,
    body: patch
  });
  return mapEquipamento(row);
}

async function deleteEquipamento(academyId, id) {
  await sbFetch('equipamentos', {
    method: 'DELETE',
    query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}`
  });
  return { id };
}

async function getAnnouncements(academyId) {
  const q = academyId ? `academy_id=eq.${encodeURIComponent(academyId)}&order=created_at.desc` : 'order=created_at.desc';
  const rows = await sbFetch('announcements', { query: q });
  return (rows || []).map(mapAnnouncement);
}

async function insertAnnouncement(academyId, data) {
  const row = await sbFetch('announcements', {
    method: 'POST',
    single: true,
    body: {
      id: crypto.randomUUID(),
      academy_id: academyId,
      title: data.title,
      audience: data.audience || 'Todos',
      message: data.message,
      created_at: new Date().toISOString()
    }
  });
  return mapAnnouncement(row);
}

async function deleteAnnouncement(academyId, id) {
  await sbFetch('announcements', { method: 'DELETE', query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}` });
  return { id };
}

// ── TAREFAS OPERACIONAIS (HOJE) ───────────────────────────────────────────
async function getTasks(academyId) {
  const q = academyId ? `academy_id=eq.${encodeURIComponent(academyId)}&order=created_at.desc` : 'order=created_at.desc';
  return (await orFallback(sbFetch('tasks', { query: q }), [])) || [];
}

async function insertTask(academyId, data) {
  return await sbFetch('tasks', {
    method: 'POST',
    single: true,
    body: {
      id: crypto.randomUUID(),
      academy_id: academyId,
      title: String(data.title || '').trim(),
      responsible: String(data.responsible || '').trim(),
      priority: data.priority || 'Média',
      status: data.status || 'Pendente',
      due_date: data.dueDate || null,
      created_at: new Date().toISOString()
    }
  });
}

async function updateTask(academyId, id, data) {
  const patch = {};
  if (data.status !== undefined) patch.status = data.status;
  return await sbFetch('tasks', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}`,
    single: true,
    body: patch
  });
}

async function deleteTask(academyId, id) {
  await sbFetch('tasks', { method: 'DELETE', query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}` });
  return { id };
}

async function buildDashboard(academyId) {
  const [members, equipamentos, tasks, presenca] = await Promise.all([
    getMembers(academyId),
    orFallback(getEquipamentos(academyId), []),
    orFallback(getTasks(academyId), []),
    getStatusPresenca(academyId)
  ]);
  const activeMembers = members.filter(m => m.status === 'Ativo').length;
  const equipamentosAtencao = equipamentos.filter(e => e.status !== 'Operacional').length;
  const pendingTasks = tasks.filter(t => t.status !== 'Concluída').length;
  const accessibilityNotes = members.filter(
    m => m.accessibilityNeeds && m.accessibilityNeeds !== 'Nenhuma informada' && m.accessibilityNeeds !== ''
  ).length;

  return {
    activeMembers,
    totalEquipamentos: equipamentos.length,
    equipamentosAtencao,
    pendingTasks,
    accessibilityNotes,
    presentesNaAcademia: presenca.totalPresentes
  };
}

module.exports = {
  initDb,
  sbFetch,
  orFallback,
  mapUser,
  TZ_APP,
  getFichasAluno,
  salvarFichasAluno,
  hashPassword,
  verifyPassword,
  getAcademies,
  getAcademyById,
  createAcademyWithAdmin,
  upsertAcademyAdmin,
  updateAcademy,
  updateAcademyStatus,
  deleteAcademy,
  deleteLead,
  deleteStudentLead,
  insertPedidoPrivacidade,
  getPedidosPrivacidade,
  updatePedidoPrivacidadeStatus,
  deletePedidoPrivacidade,
  getPlataformaValor,
  setPlataformaValor,
  searchActiveProAcademiesByCity,
  insertStudentLead,
  getStudentLeadsByAcademy,
  updateStudentLeadStatus,
  getUserByEmail,
  getUsersByEmail,
  getUserById,
  getMembers,
  getMemberById,
  insertMemberWithLogin,
  updateMember,
  deleteMember,
  getEquipamentos,
  insertEquipamento,
  updateEquipamento,
  deleteEquipamento,
  getAnnouncements,
  insertAnnouncement,
  deleteAnnouncement,
  getTasks,
  insertTask,
  updateTask,
  deleteTask,
  isPlanoVencido,
  temEntradaAberta,
  registrarEntradaApp,
  registrarPresencaBiometrica,
  registrarSaidaCatraca,
  getStatusPresenca,
  getEstatisticasCatraca,
  listarDespesas,
  inserirDespesa,
  excluirDespesa,
  getFinanceiroResumo,
  salvarFinanceiroConfig,
  calcularVencimentoAluno,
  getPerfilAluno,
  updatePerfilAluno,
  registrarTreino,
  getTreinosAluno,
  getTreinosAcademia,
  getResumoAluno,
  buildDashboard,
  insertLead,
  getLeads,
  updateLeadStatus
};
