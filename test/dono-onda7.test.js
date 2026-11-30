// Onda 7 — Painel do dono: menu em 5 grupos, Início com 3 números e próximas ações,
// movimento em Resultados, delegação sem handlers inline e mensagens didáticas.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUB = path.join(__dirname, '..', 'frontend', 'public');
const ler = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const secao = (html, id) => {
  const i = html.indexOf(`<section id="${id}"`);
  if (i < 0) return '';
  const f = html.indexOf('<section id="', i + 10);
  return html.slice(i, f < 0 ? html.length : f);
};

test('dono: nenhum handler inline e nenhum style inline no HTML', () => {
  const html = ler('admin.html');
  assert.doesNotMatch(html, /\son(click|change|input|submit)=/, 'handler inline restante');
  assert.doesNotMatch(html, /\sstyle="/, 'style inline restante');
});

test('dono: menu com 5 grupos cujos nomes são de área de trabalho', () => {
  const html = ler('admin.html');
  const grupos = [...html.matchAll(/<div class="fg-nav-group">([^<]+)<\/div>/g)].map(m => m[1]);
  assert.deepEqual(grupos, ['Principal', 'Alunos', 'Operação', 'Financeiro', 'Comunicação']);
});

test('dono: os contadores do menu continuam existindo (o JS os preenche)', () => {
  const html = ler('admin.html');
  for (const id of ['navBadgeAlunos', 'navBadgeVencidos', 'navBadgeLeads', 'navBadgeEquip', 'navBadgePresentes']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
});

test('dono: Início traz só os 3 números do mês, próximas ações e primeiros passos', () => {
  const inicio = secao(ler('admin.html'), 'view-painel');
  for (const id of ['kpiReceitaMes', 'metric-alunos', 'metric-vencendo', 'listaProximasAcoes', 'cardPrimeirosPassos']) {
    assert.match(inicio, new RegExp(`id="${id}"`), `Início sem ${id}`);
  }
  assert.doesNotMatch(inicio, /heatmapGridContainer/, 'mapa de calor não deve estar no Início');
  assert.doesNotMatch(inicio, /kpiAcessosMes/, 'acessos não devem estar no Início');
});

test('dono: movimento (mapa de calor, acessos) e resumo do mês estão em Resultados', () => {
  const res = secao(ler('admin.html'), 'view-resultados');
  for (const id of ['heatmapGridContainer', 'kpiAcessosMes', 'metric-recursos', 'resumoBoxReceita']) {
    assert.match(res, new RegExp(`id="${id}"`), `Resultados sem ${id}`);
  }
});

test('dono: todo destino de navegação aponta para uma tela existente', () => {
  const html = ler('admin.html');
  const destinos = [...html.matchAll(/data-view="([^"]+)"/g)].map(m => m[1]);
  assert.ok(destinos.length >= 9);
  for (const d of destinos) assert.match(html, new RegExp(`<section id="${d}"`), `tela ${d} não existe`);
});

test('dono: delegação carregada e chamada após carregar os dados', () => {
  const admin = ler('admin.js');
  assert.match(admin, /'admin-inicio\.js'/, 'módulo fora do carregador');
  const inicioJs = ler('admin-inicio.js');
  assert.match(inicioJs, /data-on-click/);
  assert.match(inicioJs, /window\.renderInicioDono = function/);
  assert.match(ler('admin-painel.js'), /window\.renderInicioDono\(\)/, 'carregarTudo não atualiza o Início');
});

test('dono: a lógica de próximas ações cobre vencimento, interessados e manutenção (sem reservas, B3)', () => {
  const inicioJs = ler('admin-inicio.js');
  assert.match(inicioJs, /plano\(s\) vencido\(s\) ou vencendo em 7 dias/);
  assert.match(inicioJs, /interessado\(s\) novo\(s\)/);
  assert.match(inicioJs, /em manutenção/);
  assert.doesNotMatch(inicioJs, /reserva\(s\) para hoje/);
  assert.match(inicioJs, /\/api\/captacao\/alunos/);
});

test('dono: mensagens vazias dizem o que fazer, não só que não há nada', () => {
  const todas = ['admin-alunos.js', 'admin-painel.js', 'admin-leads.js', 'admin-recursos.js'].map(ler).join('\n');
  assert.doesNotMatch(todas, /'Nenhum aluno encontrado\.'/);
  assert.match(todas, /Use “Novo aluno” para matricular o primeiro\./);
  assert.match(todas, /Cadastre salas e aparelhos para acompanhar o inventário\./);
});
