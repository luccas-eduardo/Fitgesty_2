/*
  Fluxos de gestão (auditoria 2026-11-29):
  - superadmin troca o plano de uma academia (acesso completo ao sistema);
  - a troca de plano liga/desliga o funil de captação de alunos na busca pública;
  - exclusão de lead: superadmin apaga leads de donos de academia; dono apaga só os
    leads de alunos da PRÓPRIA academia (plano Pro). Executa in-process, banco temporário.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-fluxos-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-fluxos@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-fluxos-12345';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-fluxos-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server } = require('../backend/server');

let ipSeq = 200;
const novoIp = () => `10.8.0.${++ipSeq}`;

function call(method, url, { token, body, ip = novoIp() } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = Readable.from(payload ? [Buffer.from(payload)] : []);
    req.method = method;
    req.url = url;
    req.socket = { remoteAddress: ip };
    req.headers = { host: 'localhost:3000', 'content-type': 'application/json' };
    if (token) req.headers.authorization = `Bearer ${token}`;
    const res = {
      req,
      _headers: {},
      setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
      getHeader(k) { return this._headers[k.toLowerCase()]; },
      writeHead(status, h = {}) {
        this.status = status;
        for (const [k, v] of Object.entries(h)) this._headers[k.toLowerCase()] = v;
      },
      end(data) {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch { /* não-JSON */ }
        resolve({ status: this.status, headers: this._headers, body: parsed, raw: data });
      }
    };
    server.emit('request', req, res);
    setTimeout(() => reject(new Error(`timeout ${method} ${url}`)), 5000).unref();
  });
}

let superToken, tokenDonoA, tokenDonoB, tokenStarter;
let academiaA, academiaB, academiaStarter;

async function loginDe(email, password) {
  const r = await call('POST', '/api/login', { body: { email, password } });
  return r.body.token;
}

before(async () => {
  await db.initDb();
  superToken = await loginDe(process.env.SUPER_ADMIN_EMAIL, process.env.SUPER_ADMIN_PASSWORD);
  academiaA = await db.createAcademyWithAdmin({
    academyName: 'Academia Fluxo A', ownerName: 'Dono A', ownerEmail: 'dono-a@fluxo.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  academiaB = await db.createAcademyWithAdmin({
    academyName: 'Academia Fluxo B', ownerName: 'Dono B', ownerEmail: 'dono-b@fluxo.com',
    password: 'senha123', plan: 'Pro', cidade: 'Dourados', uf: 'MS'
  });
  academiaStarter = await db.createAcademyWithAdmin({
    academyName: 'Academia Fluxo Starter', ownerName: 'Dono Starter', ownerEmail: 'starter@fluxo.com',
    password: 'senha123', plan: 'Starter', cidade: 'Campo Grande', uf: 'MS'
  });
  tokenDonoA = await loginDe('dono-a@fluxo.com', 'senha123');
  tokenDonoB = await loginDe('dono-b@fluxo.com', 'senha123');
  tokenStarter = await loginDe('starter@fluxo.com', 'senha123');
});

function leadAlunoValido(academyId) {
  return {
    nome: 'Aluno Fluxo', whatsapp: '(00) 90000-0301', email: null, cidade_informada: 'Campo Grande',
    academy_id: academyId, modalidades: ['Musculação'], periodo_contato: 'Tarde', observacao: null,
    consentimento_lgpd: true, consentimento_em: new Date().toISOString(), origem_url: null,
    dispositivo: 'desktop', utm_source: null, utm_campaign: null
  };
}

test('superadmin troca o plano da academia; outros perfis não', async () => {
  const ok = await call('PUT', `/api/superadmin/academies/${academiaStarter.id}`, { token: superToken, body: { plan: 'Pro' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.plan, 'Pro');

  const invalido = await call('PUT', `/api/superadmin/academies/${academiaStarter.id}`, { token: superToken, body: { plan: 'Diamante' } });
  assert.equal(invalido.status, 400);

  const dono = await call('PUT', `/api/superadmin/academies/${academiaStarter.id}`, { token: tokenDonoA, body: { plan: 'Starter' } });
  assert.equal(dono.status, 403);
});

test('troca de plano liga e desliga o funil na busca pública de academias', async () => {
  const antes = await call('GET', '/api/captacao/academias?cidade=Campo%20Grande');
  assert.ok(antes.body.some(a => a.id === academiaStarter.id), 'após virar Pro deve aparecer');

  await call('PUT', `/api/superadmin/academies/${academiaStarter.id}`, { token: superToken, body: { plan: 'Starter' } });
  const depois = await call('GET', '/api/captacao/academias?cidade=Campo%20Grande');
  assert.ok(!depois.body.some(a => a.id === academiaStarter.id), 'Starter não deve aparecer');
  assert.ok(depois.body.some(a => a.id === academiaA.id), 'Pro continua aparecendo');
});

test('superadmin exclui lead de dono de academia; segunda exclusão dá 404; dono não exclui', async () => {
  const criado = await call('POST', '/api/leads/capturar', {
    body: {
      nome: 'Dono Teste Exclusao', whatsapp: '(00) 90000-0401', email: 'dono.excl@exemplo.com',
      situacao_negocio: 'Já está em funcionamento', tamanho_alunos: 'Até 200 alunos',
      modalidades: ['Pilates'], objetivo: 'Captação de alunos', consentimento_lgpd: true,
      metadata: { originUrl: 'http://localhost:3000/', device: 'desktop', utms: {} }
    }
  });
  assert.equal(criado.status, 201);
  const id = criado.body.leadId;

  const dono = await call('DELETE', `/api/leads/${id}`, { token: tokenDonoA });
  assert.equal(dono.status, 403);

  const apagou = await call('DELETE', `/api/leads/${id}`, { token: superToken });
  assert.equal(apagou.status, 200);

  const de_novo = await call('DELETE', `/api/leads/${id}`, { token: superToken });
  assert.equal(de_novo.status, 404);
});

test('dono exclui só os leads de alunos da própria academia (isolamento entre academias)', async () => {
  const leadA = await db.insertStudentLead(leadAlunoValido(academiaA.id));
  const leadB = await db.insertStudentLead(leadAlunoValido(academiaB.id));

  const dePraOutra = await call('DELETE', `/api/captacao/alunos/${leadB.id}`, { token: tokenDonoA });
  assert.equal(dePraOutra.status, 404, 'dono A não pode apagar lead da academia B');

  const proprio = await call('DELETE', `/api/captacao/alunos/${leadA.id}`, { token: tokenDonoA });
  assert.equal(proprio.status, 200);

  const repetido = await call('DELETE', `/api/captacao/alunos/${leadA.id}`, { token: tokenDonoA });
  assert.equal(repetido.status, 404);

  const starter = await call('DELETE', `/api/captacao/alunos/${leadB.id}`, { token: tokenStarter });
  assert.equal(starter.status, 403, 'academia Starter não usa o funil de alunos');
});

// ── Interface: os botões dos fluxos novos existem e o botão falso de check-in saiu ──
const fs2 = require('node:fs');
const path2 = require('node:path');
const pub = (f) => fs2.readFileSync(path2.join(__dirname, '..', 'frontend', 'public', f), 'utf8');

test('interface: superadmin troca plano e exclui lead; dono exclui interessado', () => {
  assert.match(pub('superadmin-empresas.js'), /fg-sa-plan-select/, 'seletor de plano no superadmin');
  assert.match(pub('superadmin-empresas.js'), /body: JSON\.stringify|'PUT', \{ plan: plano \}/, 'troca de plano chama PUT');
  assert.match(pub('superadmin-page.js'), /excluirLeadSa/, 'exclusão de lead no superadmin');
  assert.match(pub('superadmin-leads.js'), /fg-lead-delete-btn/, 'botão excluir na tabela do superadmin');
  assert.match(pub('admin-leads.js'), /excluirLeadAluno/, 'exclusão de interessado no painel do dono');
  assert.match(pub('admin.html'), /<th>Ações<\/th>/, 'cabeçalho da coluna de ações no painel do dono');
});

test('interface: funcionário não tem mais o botão de check-in que só mostrava um alerta', () => {
  assert.doesNotMatch(pub('funcionario.html'), /onclick="checkInStudent\(/, 'botão de check-in falso ainda presente');
});

test('landing: recursos Em breve descrevem a próxima versão', () => {
  const idx = pub('index.html');
  assert.match(idx, /Próxima versão: sugestões prontas/, 'Pro sem descrição da próxima versão');
  assert.match(idx, /Na próxima versão, um assistente com inteligência artificial/, 'Enterprise sem descrição da próxima versão');
});

// ── Configuração da plataforma (planos SaaS e despesas) guardada no servidor ──
test('plataforma: superadmin lê e salva planos e despesas no servidor; outros perfis não', async () => {
  const vazio = await call('GET', '/api/superadmin/plataforma', { token: superToken });
  assert.equal(vazio.status, 200);
  assert.equal(vazio.body.planos, null, 'sem nada salvo, o front usa os padrões');

  const planos = [
    { id: 'Starter', nome: 'Starter (1 unidade)', preco: 149 },
    { id: 'Pro', nome: 'Pro (Completo)', preco: 319.9 }
  ];
  const salvou = await call('PUT', '/api/superadmin/plataforma/planos', { token: superToken, body: { planos } });
  assert.equal(salvou.status, 200);
  const lido = await call('GET', '/api/superadmin/plataforma', { token: superToken });
  assert.equal(lido.body.planos[1].preco, 319.9, 'preço persistido no servidor');

  const precoNegativo = await call('PUT', '/api/superadmin/plataforma/planos', { token: superToken, body: { planos: [{ id: 'X', nome: 'X', preco: -5 }] } });
  assert.equal(precoNegativo.status, 400);

  const duplicado = await call('PUT', '/api/superadmin/plataforma/planos', { token: superToken, body: { planos: [{ id: 'A', nome: 'A', preco: 1 }, { id: 'A', nome: 'B', preco: 2 }] } });
  assert.equal(duplicado.status, 400);

  const despesas = [{ id: 'd1', mes: '2026-11', categoria: 'Infraestrutura Cloud (Render/Supabase)', descricao: 'Render Pro', valor: 85.5 }];
  const despOk = await call('PUT', '/api/superadmin/plataforma/despesas', { token: superToken, body: { despesas } });
  assert.equal(despOk.status, 200);
  const despMes = await call('PUT', '/api/superadmin/plataforma/despesas', { token: superToken, body: { despesas: [{ ...despesas[0], mes: '11/2026' }] } });
  assert.equal(despMes.status, 400, 'mês fora do formato AAAA-MM');

  const dono = await call('PUT', '/api/superadmin/plataforma/planos', { token: tokenDonoA, body: { planos } });
  assert.equal(dono.status, 403);
  const leitura = await call('GET', '/api/superadmin/plataforma', { token: tokenDonoA });
  assert.equal(leitura.status, 403);
});

test('superadmin vê, altera e exclui os alunos interessados de qualquer academia; dono não', async () => {
  const lead = await db.insertStudentLead(leadAlunoValido(academiaA.id));
  const lista = await call('GET', `/api/superadmin/academies/${academiaA.id}/alunos`, { token: superToken });
  assert.equal(lista.status, 200);
  assert.ok(lista.body.some(l => l.id === lead.id), 'superadmin enxerga o interessado da academia');

  const status = await call('PUT', `/api/superadmin/academies/${academiaA.id}/alunos/${lead.id}`, { token: superToken, body: { status: 'em_contato' } });
  assert.equal(status.status, 200);
  const statusInvalido = await call('PUT', `/api/superadmin/academies/${academiaA.id}/alunos/${lead.id}`, { token: superToken, body: { status: 'ligar' } });
  assert.equal(statusInvalido.status, 400);

  const dono = await call('GET', `/api/superadmin/academies/${academiaA.id}/alunos`, { token: tokenDonoA });
  assert.equal(dono.status, 403);

  const apagou = await call('DELETE', `/api/superadmin/academies/${academiaA.id}/alunos/${lead.id}`, { token: superToken });
  assert.equal(apagou.status, 200);
  const de_novo = await call('DELETE', `/api/superadmin/academies/${academiaA.id}/alunos/${lead.id}`, { token: superToken });
  assert.equal(de_novo.status, 404);
});

test('superadmin: resumo financeiro calculado no servidor; dono não acessa', async () => {
  const r = await call('GET', '/api/superadmin/resumo', { token: superToken });
  assert.equal(r.status, 200);
  assert.equal(typeof r.body.receitaMensal, 'number');
  assert.equal(r.body.lucro, r.body.receitaMensal - r.body.totalDespesas);
  assert.ok(r.body.academiasAtivas <= r.body.totalAcademias);
  assert.equal((await call('GET', '/api/superadmin/resumo', { token: tokenDonoA })).status, 403);
});
