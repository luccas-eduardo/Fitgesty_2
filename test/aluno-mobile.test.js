// Onda 6 / Onda 10 — Aluno mobile-first: estrutura da página, navegação sem handlers inline,
// sem reservas (B3) e biometria preservada.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUB = path.join(__dirname, '..', 'frontend', 'public');
const ler = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

test('aluno: nenhum handler inline e nenhum style inline no HTML', () => {
  const html = ler('aluno.html');
  assert.doesNotMatch(html, /\sonclick=/, 'handler inline restante');
  assert.doesNotMatch(html, /\sstyle="/, 'style inline restante');
});

test('aluno: a tela inicial é Hoje e o menu tem Hoje, Treinos, Avisos e Perfil (sem Reservas)', () => {
  const html = ler('aluno.html');
  assert.match(html, /<section id="aluno-view-hoje" class="view-panel active">/);
  for (const v of ['hoje', 'inicio', 'avisos', 'perfil']) {
    assert.match(html, new RegExp(`data-view="aluno-view-${v}"`), `item de menu ${v}`);
  }
  assert.doesNotMatch(html, /aluno-view-reservas/, 'reservas removidas (B3)');
});

test('aluno: barra inferior com 4 destinos para o celular', () => {
  const html = ler('aluno.html');
  const barra = /<nav class="fg-bottom-nav"[\s\S]*?<\/nav>/.exec(html);
  assert.ok(barra, 'barra inferior existe');
  const itens = barra[0].match(/class="fg-bottom-item/g) || [];
  assert.equal(itens.length, 4);
  assert.doesNotMatch(barra[0], /Reservas/i);
});

test('aluno: todo destino de navegação aponta para uma tela existente', () => {
  const html = ler('aluno.html');
  const destinos = [...html.matchAll(/data-(?:view|go)="([^"]+)"/g)].map(m => m[1]);
  assert.ok(destinos.length > 0);
  for (const d of destinos) {
    assert.match(html, new RegExp(`<section id="${d}"`), `tela ${d} não existe`);
  }
});

test('aluno: presença na academia usa /api/catraca/passagem e /api/equipamentos não é reservável (B2/B3)', () => {
  const js = ler('aluno.js');
  assert.doesNotMatch(js, /\/api\/reservas/, 'sem rota de reservas');
  assert.match(js, /\/api\/catraca\/passagem/);
});

test('aluno: biometria segura (WebAuthn novo em aluno-biometria.js, sem rotas antigas no aluno.js)', () => {
  const html = ler('aluno.html');
  const js = ler('aluno.js');
  const bioJs = ler('aluno-biometria.js');

  assert.match(html, /<script src="aluno-biometria\.js"><\/script>/);
  assert.match(html, /id="btnRegisterBiometric"/);
  assert.match(html, /id="biometriaLista"/);

  assert.doesNotMatch(js, /\/api\/biometric\//);
  assert.doesNotMatch(js, /localStorage\.setItem\(['"]fit_biometric_cred_id/);

  assert.match(bioJs, /\/api\/webauthn\/register-options/);
  assert.match(bioJs, /\/api\/webauthn\/register-verify/);
  assert.match(bioJs, /\/api\/webauthn\/credenciais/);
  assert.match(bioJs, /getPublicKey/);
  assert.match(bioJs, /getAuthenticatorData/);
  assert.match(bioJs, /getPublicKeyAlgorithm/);
  assert.match(bioJs, /FGAcoes\.confirmar/);
});

test('aluno: a barra inferior só aparece em telas estreitas', () => {
  const css = ler('fitgesty-ui.css');
  assert.match(css, /\.fg-bottom-nav \{ display: none; \}/);
  assert.match(css, /@media \(max-width: 1023px\)[\s\S]*\.fg-bottom-nav \{ position: fixed/);
});

test('aluno: cada item da barra inferior tem o nome da tela (senão o título volta a "Visão geral")', () => {
  const html = ler('aluno.html');
  const barra = /<nav class="fg-bottom-nav"[\s\S]*?<\/nav>/.exec(html)[0];
  const botoes = barra.match(/<button[^>]*>/g) || [];
  assert.equal(botoes.length, 4);
  for (const b of botoes) assert.match(b, /data-crumb="[^"]+"/, `sem data-crumb: ${b}`);
});
