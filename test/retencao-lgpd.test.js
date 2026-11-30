// Decisões do fundador (2026-11-30, ADR-014): contato de privacidade por e-mail,
// status "Aguardando retorno" para leads que não viraram cliente e retenção de 12 meses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { LEAD_STATUSES } = require('../backend/captacao-validation');
const { selecionarExpirados, STATUS_RETENCAO } = require('../backend/db-lgpd');

const PUBLIC = path.join(__dirname, '..', 'frontend', 'public');
const ler = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const EMAIL_PESSOAL = ['kazuhirokamim', 'gmail.com'].join('@');

test('feliz: "aguardando_retorno" é status válido no servidor e aparece nos 3 painéis com rótulo legível', () => {
  assert.ok(LEAD_STATUSES.includes('aguardando_retorno'), 'LEAD_STATUSES sem aguardando_retorno');
  // Os status antigos continuam válidos (dados já gravados não podem virar inválidos).
  for (const st of ['novo', 'em_contato', 'matriculado', 'descartado']) {
    assert.ok(LEAD_STATUSES.includes(st), `status ${st} sumiu`);
  }
  for (const f of ['admin-leads.js', 'superadmin-leads.js', 'superadmin-page.js']) {
    assert.match(ler(f), /aguardando_retorno/, `${f} não oferece aguardando_retorno`);
  }
  assert.match(ler('admin-leads.js'), /'Aguardando retorno'/);
  assert.match(ler('superadmin-leads.js'), /'Aguardando retorno'/);
});

// O e-mail pessoal saiu da LP: o canal é a página de privacidade (ADR-017). A LP não inicia
// contato (leads.test.js, "proteção"): sem mailto. O prazo de 12 meses fica no rodapé e na página.
test('feliz: LP tem link para a página de privacidade, sem e-mail pessoal nem mailto; rodapé e página informam os 12 meses', () => {
  const html = ler('index.html');
  const rodape = html.slice(html.indexOf('class="lp-footer-lgpd"'), html.indexOf('</footer>'));
  const pagina = ler('privacidade.html');
  assert.ok(rodape.length > 0, 'rodapé não encontrado');
  assert.ok(!html.includes(EMAIL_PESSOAL) && !pagina.includes(EMAIL_PESSOAL), 'e-mail pessoal ainda aparece');
  assert.match(html, /<a href="\/privacidade\.html"[^>]*>Privacidade e seus dados \(LGPD\)<\/a>/);
  for (const [nome, trecho] of [['rodapé', rodape], ['página', pagina]]) {
    assert.ok(!/mailto:/i.test(trecho), `${nome} não pode ter mailto (a LP não inicia contato)`);
    assert.match(trecho, /12 meses/, `${nome} sem o prazo de retenção`);
  }
});

test('borda: os dois chats avisam o prazo de 12 meses no consentimento, mantendo a frase do chat de lead e a nova frase do chat de aluno', () => {
  const bot = ler('lead-bot.js');
  const aluno = ler('lead-bot-aluno.js');
  assert.match(bot, /Seus dados serão usados apenas para este atendimento\. Você pode pedir a exclusão a qualquer momento\./);
  assert.match(aluno, /Seus dados serão enviados à academia escolhida e à equipe da plataforma FitGesty, que opera o serviço e pode consultá-los e excluí-los\./);
  for (const [f, src] of [['lead-bot.js', bot], ['lead-bot-aluno.js', aluno]]) {
    const linha = src.split('\n').find((l) => /var LGPD_/.test(l)) || '';
    assert.match(linha, /12 meses/, `${f}: texto de consentimento sem o prazo de 12 meses`);
  }
});

test('erro: rótulo do status no superadmin não pode exibir sublinhado ("aguardando retorno", não "aguardando_retorno")', () => {
  const src = ler('superadmin-page.js');
  // .replace('_', ' ') troca só o primeiro sublinhado; o rótulo tem de vir de um mapa legível.
  assert.ok(!/\.replace\('_', ' '\)/.test(src), 'superadmin-page.js ainda usa replace de um sublinhado só');
  assert.match(src, /'Aguardando retorno'/);
});

// ── Comportamento da purga (contrato do ADR-014), com dados em memória ─────
const AGORA = new Date('2026-11-30T00:00:00.000Z');
const registrosPorStatus = (criado_em) => LEAD_STATUSES.map((status) => ({ id: status, status, criado_em }));

test('comportamento: com mais de 12 meses, só aguardando_retorno e descartado expiram, em leads de donos e de alunos', () => {
  for (const tabela of ['leads_demonstracao', 'leads_alunos']) {
    const expirados = selecionarExpirados(registrosPorStatus('2024-01-01T00:00:00Z'), AGORA, 12, STATUS_RETENCAO[tabela]);
    assert.deepEqual(expirados.map((r) => r.id).sort(), ['aguardando_retorno', 'descartado'], tabela);
  }
});

test('comportamento: dentro de 12 meses nenhum status expira, e exatamente 12 meses ainda é retido', () => {
  for (const tabela of Object.keys(STATUS_RETENCAO)) {
    assert.deepEqual(selecionarExpirados(registrosPorStatus('2026-06-01T00:00:00Z'), AGORA, 12, STATUS_RETENCAO[tabela]), [], tabela);
  }
  const exato = [{ id: 'x', status: 'aguardando_retorno', criado_em: '2025-11-30T00:00:00.000Z' }];
  assert.deepEqual(selecionarExpirados(exato, AGORA, 12, STATUS_RETENCAO.leads_alunos), []);
});

test('comportamento: status desconhecido, data inválida e lista vazia nunca expiram (preserva por padrão)', () => {
  const regs = [
    { id: 'a', status: 'qualquer', criado_em: '2020-01-01T00:00:00Z' },
    { id: 'b', status: 'aguardando_retorno', criado_em: 'lixo' },
    { id: 'c', status: 'aguardando_retorno' }
  ];
  assert.deepEqual(selecionarExpirados(regs, AGORA, 12, STATUS_RETENCAO.leads_demonstracao), []);
  assert.deepEqual(selecionarExpirados([], AGORA, 12, STATUS_RETENCAO.leads_demonstracao), []);
  assert.deepEqual(selecionarExpirados(null, AGORA, 12, STATUS_RETENCAO.leads_demonstracao), []);
});
