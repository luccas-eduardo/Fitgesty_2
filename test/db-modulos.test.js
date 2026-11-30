/*
  Caracterização da divisão de backend/db.js em módulos (db-core, db-membros, db-presenca,
  db-financeiro, db-treinos, db-leads). Garante: mesma superfície de exports, helpers puros
  intactos e os caminhos de fallback de coluna ausente (Supabase) que usam helpers do núcleo.
  Roda em modo "Supabase" com fetch simulado (sem banco local).
*/
delete process.env.FITGESTY_LOCAL_DB;
process.env.SUPABASE_URL = 'https://stub.supabase.co';
process.env.SUPABASE_KEY = 'stub-key';
process.env.NODE_ENV = 'test';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const db = require('../backend/db');
const core = require('../backend/db-core');
const financeiro = require('../backend/db-financeiro');
const treinos = require('../backend/db-treinos');
const presenca = require('../backend/db-presenca');
const leads = require('../backend/db-leads');
const membros = require('../backend/db-membros');

const fetchOriginal = globalThis.fetch;
afterEach(() => { globalThis.fetch = fetchOriginal; });

const EXPORTS_ESPERADOS = [
  'initDb', 'SENHA_MIN', 'upgradeLegacyPassword', 'sbFetch', 'orFallback', 'mapUser', 'TZ_APP', 'getFichasAluno', 'salvarFichasAluno',
  'hashPassword', 'verifyPassword', 'getAcademies', 'getAcademyById', 'createAcademyWithAdmin',
  'upsertAcademyAdmin', 'updateAcademy', 'updateAcademyStatus', 'deleteAcademy', 'deleteLead',
  'deleteStudentLead', 'insertPedidoPrivacidade', 'getPedidosPrivacidade',
  'updatePedidoPrivacidadeStatus', 'deletePedidoPrivacidade', 'getPlataformaValor',
  'setPlataformaValor', 'searchActiveProAcademiesByCity', 'insertStudentLead',
  'getStudentLeadsByAcademy', 'updateStudentLeadStatus', 'getUserByEmail', 'getUsersByEmail',
  'getUserById', 'getMembers', 'getMemberById', 'insertMemberWithLogin', 'updateMember',
  'deleteMember', 'getEquipamentos', 'insertEquipamento', 'updateEquipamento', 'deleteEquipamento',
  'getAnnouncements', 'insertAnnouncement', 'deleteAnnouncement', 'getTasks', 'insertTask',
  'updateTask', 'deleteTask', 'isPlanoVencido', 'temEntradaAberta', 'registrarEntradaApp',
  'registrarPresencaBiometrica', 'registrarSaidaCatraca', 'getStatusPresenca',
  'getEstatisticasCatraca', 'listarDespesas', 'inserirDespesa', 'excluirDespesa',
  'getFinanceiroResumo', 'salvarFinanceiroConfig', 'calcularVencimentoAluno', 'getPerfilAluno',
  'updatePerfilAluno', 'registrarTreino', 'getTreinosAluno', 'getTreinosAcademia',
  'getResumoAluno', 'buildDashboard', 'insertLead', 'getLeads', 'updateLeadStatus'
];

function respostaJson(status, corpo) {
  return { ok: status >= 200 && status < 300, status, text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)) };
}

test('feliz: db.js exporta exatamente a mesma superfície e reaproveita as funções dos módulos', () => {
  assert.deepEqual(Object.keys(db).sort(), [...EXPORTS_ESPERADOS].sort());
  for (const nome of EXPORTS_ESPERADOS) {
    assert.notEqual(db[nome], undefined, `export ausente: ${nome}`);
    if (nome !== 'TZ_APP' && nome !== 'SENHA_MIN') assert.equal(typeof db[nome], 'function', nome);
  }
  assert.equal(typeof db.TZ_APP, 'string');
  assert.equal(db.sbFetch, core.sbFetch);
  assert.equal(db.getMembers, membros.getMembers);
  assert.equal(db.registrarEntradaApp, presenca.registrarEntradaApp);
  assert.equal(db.getFinanceiroResumo, financeiro.getFinanceiroResumo);
  assert.equal(db.registrarTreino, treinos.registrarTreino);
  assert.equal(db.insertLead, leads.insertLead);
});

test('feliz: helpers puros mantêm o comportamento (hash, plano vencido, planos, vencimento)', () => {
  const hash = db.hashPassword('segredo1');
  assert.match(hash, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
  assert.equal(db.verifyPassword('segredo1', hash), true);
  assert.equal(db.verifyPassword('outra', hash), false);

  assert.equal(db.isPlanoVencido({ planEndDate: '2000-01-01' }), true);
  assert.equal(db.isPlanoVencido({ planEndDate: '2999-01-01' }), false);

  const planos = financeiro.normalizarPlanos([{ id: 'x', nome: ' Gold ', preco: '99', dias: 15 }]);
  assert.deepEqual(planos, [{ id: 'x', nome: 'Gold', preco: 99, dias: 15 }]);
  assert.equal(db.calcularVencimentoAluno({ planEndDate: '2030-05-20T10:00:00Z' }), '2030-05-20');
});

test('borda: entradas inválidas em helpers e consultas puras', () => {
  assert.equal(db.verifyPassword('x', ''), false);
  assert.equal(db.isPlanoVencido(null), false);
  assert.equal(db.isPlanoVencido({}), false);
  assert.equal(financeiro.normalizarPlanos([]).length, 3);
  assert.equal(financeiro.normalizarPlanos([{ nome: '   ' }]).length, 0);
  assert.equal(core.isInvalidUuid({ code: '22P02' }), true);
  assert.equal(core.isInvalidUuid(null), false);
  assert.equal(core.colAusente({ code: 'PGRST204' }, 'qualquer'), true);
  assert.equal(core.colAusente(new Error('outro erro'), 'owner_phone'), false);
});

test('borda: createAcademyWithAdmin e updateAcademy refazem a gravação sem owner_phone quando a coluna não existe', async () => {
  const gravacoes = [];
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    const corpo = init.body ? JSON.parse(init.body) : null;
    if (method === 'GET') return respostaJson(406, undefined);
    if (corpo && Object.prototype.hasOwnProperty.call(corpo, 'owner_phone') && String(url).includes('/academies')) {
      return respostaJson(400, { code: 'PGRST204', message: "Could not find the 'owner_phone' column of 'academies' in the schema cache" });
    }
    gravacoes.push({ method, url: String(url), corpo });
    return respostaJson(200, corpo || {});
  };

  const academia = await db.createAcademyWithAdmin({
    academyName: 'Academia Teste', ownerName: 'Dona', ownerEmail: 'dona@teste.com',
    ownerPhone: '11999999999', password: 'senha123'
  });
  assert.equal(academia.name, 'Academia Teste');
  assert.equal('owner_phone' in academia, false);
  assert.ok(gravacoes.some(g => g.url.includes('/academies') && g.method === 'POST'));
  assert.ok(gravacoes.some(g => g.url.includes('/users') && g.corpo.role === 'admin'));

  gravacoes.length = 0;
  const atualizada = await db.updateAcademy('id-1', { ownerPhone: '11988887777', plan: 'Pro' });
  assert.equal(atualizada.plan, 'Pro');
  assert.equal('owner_phone' in atualizada, false);
  assert.equal(gravacoes.length, 1);
});

test('erro: falhas que não são coluna ausente são propagadas e validações de treino rejeitam', async () => {
  globalThis.fetch = async (url, init = {}) => {
    if ((init.method || 'GET') === 'GET') return respostaJson(406, undefined);
    return respostaJson(500, { message: 'falha interna' });
  };
  await assert.rejects(
    db.createAcademyWithAdmin({
      academyName: 'X', ownerName: 'Y', ownerEmail: 'y@teste.com', ownerPhone: '11999999999', password: 'senha123'
    }),
    /falha interna/
  );

  await assert.rejects(
    db.registrarTreino({ academyId: 'a', alunoId: 'b', alunoNome: 'C', tipo: '', minutos: 30 }),
    (err) => err.validation === true && /tipo de treino/.test(err.message)
  );
  await assert.rejects(
    db.registrarTreino({ academyId: 'a', alunoId: 'b', alunoNome: 'C', tipo: 'Cardio', minutos: 999 }),
    (err) => err.validation === true
  );

  globalThis.fetch = async () => respostaJson(404, { code: 'PGRST205', message: 'Could not find the table public.fichas_treino' });
  await assert.rejects(
    db.getFichasAluno('aluno-1'),
    (err) => err.statusCode === 503 && /fichas_treino/.test(err.message)
  );
});
