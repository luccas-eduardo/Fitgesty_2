// Decisões do fundador (2026-11-30, ADR-014): contato de privacidade por e-mail,
// status "Aguardando retorno" para leads que não viraram cliente e retenção de 12 meses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { LEAD_STATUSES } = require('../backend/captacao-validation');

const PUBLIC = path.join(__dirname, '..', 'frontend', 'public');
const ler = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const EMAIL = '[e-mail removido]';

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

// O e-mail aparece como TEXTO, nunca como mailto: a regra do fundador (leads.test.js,
// "proteção") proíbe a LP de iniciar contato — quem escreve é o visitante.
test('feliz: LP mostra o e-mail de privacidade (texto, sem mailto) e o prazo de 12 meses na seção e no rodapé', () => {
  const html = ler('index.html');
  const secao = html.slice(html.indexOf('id="privacidade"'), html.indexOf('id="formPrivacidade"'));
  const rodape = html.slice(html.indexOf('class="lp-footer-lgpd"'), html.indexOf('</footer>'));
  assert.ok(secao.length > 0 && rodape.length > 0, 'seção de privacidade ou rodapé não encontrados');
  for (const [nome, trecho] of [['seção', secao], ['rodapé', rodape]]) {
    assert.ok(trecho.includes(EMAIL), `${nome} sem o e-mail de privacidade`);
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
