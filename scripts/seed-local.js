/*
  Popula o banco local simulado (backend/db.json) com dados de demonstração,
  usando as próprias funções de backend/db.js — assim as senhas e os formatos
  são idênticos aos de produção.

  Uso: npm run seed:local           (apaga o db.json e recria tudo)
       node scripts/seed-local.js   (sem --reset: não duplica se já houver dados)
*/

// Trava de segurança: o seed NUNCA pode escrever no Supabase real.
process.env.FITGESTY_LOCAL_DB = '1';

// Credenciais de teste do modo local (só se não vierem do ambiente).
// Defaults de produção em backend/db.js e backend/server.js não são alterados.
if (!process.env.SUPER_ADMIN_EMAIL) process.env.SUPER_ADMIN_EMAIL = 'mestre@example.com';
if (!process.env.SUPER_ADMIN_PASSWORD) process.env.SUPER_ADMIN_PASSWORD = 'mestre123';

const fs = require('node:fs');
const crypto = require('node:crypto');
const db = require('../backend/db');
const { dbPath, localFetch } = require('../backend/local-db');

const MESTRE = {
  email: (process.env.SUPER_ADMIN_EMAIL || 'mestre@example.com').trim().toLowerCase(),
  senha: process.env.SUPER_ADMIN_PASSWORD || 'mestre123'
};
const ADMIN = { email: 'dono@example.com', senha: 'senha1234' };
const ADMIN_STARTER = { email: 'starter@example.com', senha: 'senha1234' };
const FUNCIONARIO = { email: 'funcionario@example.com', senha: 'senha1234' };
const ALUNO = { email: 'aluno@example.com', senha: 'senha1234' };

const agora = Date.now();
const atras = (dias, horas = 0) => new Date(agora - dias * 86400000 - horas * 3600000).toISOString();
const diaFuturo = (dias) => new Date(agora + dias * 86400000).toISOString().slice(0, 10);
const mesRef = (deslocamento) => {
  const hoje = new Date();
  const d = new Date(hoje.getFullYear(), hoje.getMonth() + deslocamento, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

async function popular() {
  const academia = await db.createAcademyWithAdmin({
    academyName: 'Academia Demo',
    ownerName: 'Gestor Demo',
    ownerEmail: ADMIN.email,
    ownerPhone: '(00) 90000-1001',
    password: ADMIN.senha,
    plan: 'Pro',
    cidade: 'Campo Grande',
    uf: 'MS'
  });
  const academyId = academia.id;

  const starterAcad = await db.createAcademyWithAdmin({
    academyName: 'Academia Starter Centro',
    ownerName: 'Gestor Starter',
    ownerEmail: ADMIN_STARTER.email,
    ownerPhone: '(00) 90000-1002',
    password: ADMIN_STARTER.senha,
    plan: 'Starter',
    cidade: 'Campinas',
    uf: 'SP'
  });
  const starterId = starterAcad.id;

  await db.salvarFinanceiroConfig(starterId, {
    planos: [
      { id: 'mensal_st', nome: 'Mensal Starter', preco: 99, dias: 30 },
      { id: 'trim_st', nome: 'Trimestral Starter', preco: 269, dias: 90 }
    ]
  });
  await db.insertMemberWithLogin(starterId, {
    name: 'Camila Rocha', email: 'camila.starter@example.com', phone: '(00) 90000-1011',
    plan: 'Mensal Starter', status: 'Ativo', planEndDate: diaFuturo(25)
  });
  await db.insertMemberWithLogin(starterId, {
    name: 'Bruno Tavares', email: 'bruno.starter@example.com', phone: '(00) 90000-1012',
    plan: 'Trimestral Starter', status: 'Ativo', planEndDate: diaFuturo(3)
  });
  await db.insertMemberWithLogin(starterId, {
    name: 'Larissa Gomes', email: 'larissa.starter@example.com', phone: '(00) 90000-1013',
    plan: 'Mensal Starter', status: 'Pendente'
  });
  for (const eq of [
    { name: 'Esteira Starter', category: 'Cardio', quantity: 2, status: 'Operacional', notes: 'Área cardio' },
    { name: 'Rack de Agachamento', category: 'Musculação', quantity: 1, status: 'Em manutenção', notes: 'Ajuste de trava' },
    { name: 'Bike Spinning', category: 'Cardio', quantity: 3, status: 'Quebrado', notes: 'Correia gasta' }
  ]) await db.insertEquipamento(starterId, eq);
  await db.insertAnnouncement(starterId, {
    title: 'Boas-vindas à Starter Centro', audience: 'Todos',
    message: 'Treinos funcionais todos os dias às 18h.'
  });
  await db.insertAnnouncement(starterId, {
    title: 'Revisão de equipamentos', audience: 'Equipe',
    message: 'Acompanhar manutenção da área cardio.'
  });
  await db.insertTask(starterId, {
    title: 'Confirmar renovação dos planos', responsible: 'Recepção',
    priority: 'Alta', status: 'Pendente', dueDate: diaFuturo(2)
  });

  await localFetch('users', {
    method: 'POST',
    body: {
      id: crypto.randomUUID(),
      name: 'Colaborador Demo',
      email: FUNCIONARIO.email,
      password_hash: db.hashPassword(FUNCIONARIO.senha),
      role: 'funcionario',
      academy_id: academyId,
      created_at: new Date().toISOString()
    }
  });

  // Só o primeiro aluno recebe login (insertMemberWithLogin cria o usuário quando há "password").
  const joao = await db.insertMemberWithLogin(academyId, {
    name: 'João Aluno', email: ALUNO.email, password: ALUNO.senha,
    phone: '(00) 90000-0001', plan: 'Mensal', status: 'Ativo'
  });
  const maria = await db.insertMemberWithLogin(academyId, {
    name: 'Maria Souza', email: 'maria@example.com', phone: '(00) 90000-0002',
    plan: 'Premium Inclusivo', status: 'Ativo', accessibilityNeeds: 'Alto contraste e fonte ampliada', accessibilityConsent: true
  }, 'seed-local');
  await db.insertMemberWithLogin(academyId, {
    name: 'Pedro Lima', email: 'pedro@example.com', phone: '(00) 90000-0003', plan: 'Estudante', status: 'Pendente'
  });

  const equipamentos = [];
  for (const e of [
    { name: 'Esteira Pro 3000', category: 'Cardio', quantity: 4, status: 'Operacional', notes: 'Sala cardio' },
    { name: 'Leg Press 45', category: 'Musculação', quantity: 2, status: 'Operacional' },
    { name: 'Supino Reto', category: 'Musculação', quantity: 3, status: 'Em manutenção', notes: 'Troca de estofado' },
    { name: 'Bicicleta Ergométrica', category: 'Cardio', quantity: 5, status: 'Quebrado', notes: 'Pedal solto' },
    { name: 'Kit Kettlebell', category: 'Funcional', quantity: 10, status: 'Operacional' }
  ]) equipamentos.push(await db.insertEquipamento(academyId, e));

  await db.insertAnnouncement(academyId, { title: 'Bem-vindos à Academia Demo', audience: 'Todos', message: 'Ambiente local de demonstração do FitGesty.' });
  await db.insertAnnouncement(academyId, { title: 'Horário de feriado', audience: 'Alunos', message: 'Funcionamento das 8h às 14h no próximo feriado.' });
  await db.insertAnnouncement(academyId, { title: 'Manutenção da sala cardio', audience: 'Equipe', message: 'Bicicletas ergométricas em manutenção até sexta.' });

  await db.insertTask(academyId, { title: 'Revisar equipamentos da sala cardio', responsible: 'Carlos', priority: 'Alta', status: 'Pendente', dueDate: diaFuturo(2) });
  await db.insertTask(academyId, { title: 'Repor álcool em gel e toalhas', responsible: 'Recepção', priority: 'Média', status: 'Em andamento', dueDate: diaFuturo(1) });
  await db.insertTask(academyId, { title: 'Enviar cobrança dos alunos pendentes', responsible: 'Financeiro', priority: 'Baixa', status: 'Concluída', dueDate: diaFuturo(-1) });

  const horaNoDia = (diasAtras, hora) => {
    const d = new Date(agora - diasAtras * 86400000);
    d.setHours(hora, 0, 0, 0);
    return d.toISOString();
  };

  // B6: João tem exatamente 3 treinos anteriores com entradas/saídas correspondentes (sem entrada aberta hoje).
  const treinosJoao = [
    {
      tipo: 'Treino A — Peito e Tríceps',
      minutos: 52,
      inicio: horaNoDia(1, 18),
      exercicios: [
        { nome: 'Supino reto', series: '4x10' },
        { nome: 'Supino inclinado', series: '3x12' },
        { nome: 'Crucifixo', series: '3x12' },
        { nome: 'Tríceps corda', series: '3x12' }
      ]
    },
    {
      tipo: 'Treino B — Costas e Bíceps',
      minutos: 48,
      inicio: horaNoDia(3, 7),
      exercicios: [
        { nome: 'Puxada frontal', series: '4x10' },
        { nome: 'Remada baixa', series: '3x12' },
        { nome: 'Rosca direta', series: '3x12' }
      ]
    },
    {
      tipo: 'Treino C — Pernas',
      minutos: 60,
      inicio: horaNoDia(5, 19),
      exercicios: [
        { nome: 'Agachamento livre', series: '4x8' },
        { nome: 'Leg press 45', series: '4x12' },
        { nome: 'Cadeira extensora', series: '3x15' },
        { nome: 'Panturrilha em pé', series: '4x15' }
      ]
    }
  ];

  for (const t of treinosJoao) {
    const fim = new Date(new Date(t.inicio).getTime() + t.minutos * 60000).toISOString();
    await db.registrarEntradaApp({ academyId, alunoId: joao.id, alunoNome: joao.name, dataHora: t.inicio });
    await db.registrarTreino({ academyId, alunoId: joao.id, alunoNome: joao.name, tipo: t.tipo, minutos: t.minutos, exercicios: t.exercicios, dataHora: fim });
    await db.registrarSaidaCatraca({ academyId, alunoId: joao.id, alunoNome: joao.name, metodo: 'finalizar-treino', dataHora: fim });
  }

  const treinosMaria = [
    [maria, 'Aula Coletiva', 45, 0, 4],
    [maria, 'Alongamento', 20, 1, 2]
  ];
  for (const [aluno, tipo, minutos, dias, horas] of treinosMaria) {
    await db.registrarTreino({ academyId, alunoId: aluno.id, alunoNome: aluno.name, tipo, minutos, exercicios: [{ nome: tipo, series: '1x' }], dataHora: atras(dias, horas) });
  }

  await db.registrarPresencaBiometrica({ academyId, alunoId: maria.id, alunoNome: maria.name });

  await db.salvarFichasAluno({
    academyId,
    alunoId: joao.id,
    ativa: 'A',
    fichas: {
      A: { grupo: 'Peito e Tríceps', minutos: 55, exercicios: [{ nome: 'Supino reto', series: '4x10' }, { nome: 'Tríceps corda', series: '3x12' }] },
      B: { grupo: 'Costas e Bíceps', minutos: 50, exercicios: [{ nome: 'Puxada frontal', series: '4x10' }, { nome: 'Rosca direta', series: '3x12' }] }
    }
  });

  await db.salvarFinanceiroConfig(academyId, { despesasMensais: 3500 });
  const despesas = [
    [0, 'Utilidades', 'Conta de luz', 1200],
    [0, 'Pessoal', 'Folha da recepção', 2300],
    [-1, 'Utilidades', 'Conta de luz', 1150]
  ];
  for (const [deslocamento, categoria, descricao, valor] of despesas) {
    await db.inserirDespesa(academyId, { mesReferencia: mesRef(deslocamento), categoria, descricao, valor });
  }

  await db.insertLead({
    nome: 'Roberto Alves',
    whatsapp: '(00) 90000-0011',
    email: 'roberto@example.com',
    situacao_negocio: 'Já está em funcionamento',
    tamanho_alunos: '200 a 1.000 alunos',
    modalidades: ['Musculação', 'Funcional / Cross'],
    objetivo: 'Gestão financeira & redução de churn',
    nome_academia: 'Academia Alves Performance',
    cidade: 'Campo Grande - MS',
    observacao: 'Quer integrar catraca e automatizar cobranças mensais.',
    consentimento_lgpd: true,
    consentimento_em: new Date().toISOString(),
    utm_source: 'instagram'
  });
  await db.insertLead({
    nome: 'Fernanda Dias',
    whatsapp: '(00) 90000-0012',
    email: 'fernanda@example.com',
    situacao_negocio: 'Vou inaugurar',
    tamanho_alunos: 'Até 200 alunos',
    modalidades: ['Pilates', 'Yoga'],
    objetivo: 'Controle de acesso (catraca)',
    nome_academia: 'Studio Equilíbrio',
    cidade: 'São Paulo - SP',
    observacao: null,
    consentimento_lgpd: true,
    consentimento_em: new Date().toISOString(),
    utm_source: 'google'
  });

  await db.insertStudentLead({
    academy_id: academyId,
    nome: 'Lucas Mendes',
    whatsapp: '(00) 90000-0021',
    email: 'lucas.mendes@example.com',
    cidade_informada: 'Campo Grande',
    modalidades: ['Musculação', 'Bike Indoor'],
    periodo_contato: 'Manhã',
    observacao: 'Quer conhecer os horários das 7h.',
    consentimento_lgpd: true,
    consentimento_em: atras(1, 2),
    dispositivo: 'mobile'
  });
  await db.insertStudentLead({
    academy_id: academyId,
    nome: 'Juliana Costa',
    whatsapp: '(00) 90000-0022',
    email: null,
    cidade_informada: 'Campo Grande',
    modalidades: ['Pilates'],
    periodo_contato: 'Noite',
    observacao: null,
    consentimento_lgpd: true,
    consentimento_em: atras(0, 3),
    dispositivo: 'desktop'
  });
}

async function main() {
  const arquivo = dbPath();
  if (process.argv.includes('--reset') && fs.existsSync(arquivo)) {
    fs.rmSync(arquivo);
    console.log(`Banco local apagado: ${arquivo}`);
  }

  await db.initDb();
  if (await db.getUserByEmail(ADMIN.email)) {
    console.log(`Banco local já populado (${arquivo}). Use --reset para recriar.`);
    return;
  }

  await popular();
  console.log(`\nBanco local populado em ${arquivo}`);
  console.log('Credenciais de teste:');
  console.log(`  Superadmin  ${MESTRE.email} / ${MESTRE.senha}`);
  console.log(`  Admin Pro   ${ADMIN.email} / ${ADMIN.senha}`);
  console.log(`  Admin Start ${ADMIN_STARTER.email} / ${ADMIN_STARTER.senha}`);
  console.log(`  Funcionário ${FUNCIONARIO.email} / ${FUNCIONARIO.senha}`);
  console.log(`  Aluno       ${ALUNO.email} / ${ALUNO.senha}`);
}

main().catch((err) => {
  console.error('Falha ao popular o banco local:', err.message);
  process.exit(1);
});
