// Onda 8 — Superadmin em áreas, funcionário sobre a API atual e código morto removido.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUB = path.join(__dirname, '..', 'frontend', 'public');
const ler = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

test('código morto removido: app.js, login.js, base.css e styles.css não existem mais', () => {
  for (const f of ['app.js', 'login.js', 'base.css', 'styles.css']) {
    assert.equal(fs.existsSync(path.join(PUB, f)), false, `${f} ainda existe`);
  }
});

test('funcionário: sem handlers inline, sem style inline, sem CSS legado', () => {
  const html = ler('funcionario.html');
  assert.doesNotMatch(html, /\son(click|change|input|submit)=/);
  assert.doesNotMatch(html, /\sstyle="/);
  assert.doesNotMatch(html, /styles\.css|base\.css/);
});

test('funcionário: quatro áreas (alunos, tarefas, salas, mural) e barra inferior', () => {
  const html = ler('funcionario.html');
  for (const v of ['alunos', 'tarefas', 'salas', 'mural']) {
    assert.match(html, new RegExp(`id="func-view-${v}"`));
  }
  assert.match(html, /class="fg-bottom-nav"/);
});

test('funcionário: usa só rotas que o servidor tem e nunca cria/exclui/edita salas', () => {
  const js = ler('funcionario.js');
  assert.doesNotMatch(js, /\/api\/resources/, 'rota antiga');
  assert.doesNotMatch(js, /professor/i, 'perfil inexistente');
  assert.doesNotMatch(js, /\/api\/equipamentos[^\n]*'(PUT|POST|DELETE)'/, 'não altera equipamentos');
  assert.doesNotMatch(js, /\/api\/reservas/, 'reservas não são do funcionário');
  assert.doesNotMatch(js, /\/api\/members\/[^\n]*'PUT'/, 'funcionário não altera alunos (SECURITY-4)');
  assert.match(js, /\/api\/tasks\/\$\{encodeURIComponent\(id\)\}`, 'PUT'/);
});

test('superadmin: sem handlers inline e com 4 áreas no menu', () => {
  const html = ler('superadmin.html');
  assert.doesNotMatch(html, /\son(click|change|input|submit)=/);
  assert.doesNotMatch(html, /\sstyle="/);
  const areas = [...html.matchAll(/data-view="(sa-view-[a-z]+)"/g)].map(m => m[1]);
  assert.deepEqual([...new Set(areas)].sort(), ['sa-view-empresas', 'sa-view-financeiro', 'sa-view-leads', 'sa-view-privacidade']);
});

test('superadmin: cadastro de academia começa recolhido e há filtros de plano e situação', () => {
  const html = ler('superadmin.html');
  assert.match(html, /id="saNovaAcademiaPainel" hidden/);
  assert.match(html, /id="btnToggleNovaAcademia"/);
  assert.match(html, /id="saFiltroPlano"/);
  assert.match(html, /id="saFiltroStatus"/);
});

test('superadmin: receita e lucro vêm do servidor, não são calculados no navegador', () => {
  const js = ler('superadmin-page.js');
  assert.match(js, /\/api\/superadmin\/resumo/);
  assert.doesNotMatch(js, /obterPrecoPlanoSaas\(a\.plan\)/, 'cálculo de receita ainda no navegador');
});
