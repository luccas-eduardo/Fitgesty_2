/*
  Testes da Onda 4: Login com tema escuro ADR-012, cena por hora do dia sem chamadas externas,
  CSP intacta, ausência de Google Fonts em todo o frontend e preservação de IDs/biometria.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC = path.join(__dirname, '..', 'frontend', 'public');
const ler = (rel) => fs.readFileSync(path.join(PUBLIC, rel), 'utf8');

const { calcularPeriodoCena } = require('../frontend/public/login-page.js');

test('cálculo de período da cena por hora do dia (relógio injetado)', () => {
  const manha = calcularPeriodoCena(new Date(2026, 10, 29, 8, 0, 0));
  assert.equal(manha.classe, 'scene-morning');
  assert.equal(manha.saudacao || manha.frase, 'Bom dia! Primeiros acessos e treinos do dia começando.');

  const tarde = calcularPeriodoCena(new Date(2026, 10, 29, 14, 0, 0));
  assert.equal(tarde.classe, 'scene-afternoon');
  assert.equal(tarde.frase, 'Boa tarde! Operação, financeiro e agenda no mesmo painel.');

  const noite21 = calcularPeriodoCena(new Date(2026, 10, 29, 21, 0, 0));
  assert.equal(noite21.classe, 'scene-night');
  assert.equal(noite21.frase, 'Boa noite! Horário de pico com acessos sob controle.');

  const madrugada03 = calcularPeriodoCena(new Date(2026, 10, 29, 3, 0, 0));
  assert.equal(madrugada03.classe, 'scene-night');
  assert.equal(madrugada03.frase, 'Boa noite! Horário de pico com acessos sob controle.');

  // Bordas exatas de transição (04:59 -> night, 05:00 -> morning, 11:59 -> morning, 12:00 -> afternoon, 17:59 -> afternoon, 18:00 -> night)
  assert.equal(calcularPeriodoCena(4).classe, 'scene-night');
  assert.equal(calcularPeriodoCena(5).classe, 'scene-morning');
  assert.equal(calcularPeriodoCena(11).classe, 'scene-morning');
  assert.equal(calcularPeriodoCena(12).classe, 'scene-afternoon');
  assert.equal(calcularPeriodoCena(17).classe, 'scene-afternoon');
  assert.equal(calcularPeriodoCena(18).classe, 'scene-night');
});

test('login sem chamadas externas, sem hex literal e sem style=/on* inline', () => {
  const html = ler('login.html');
  const css = ler('login.css');
  const js = ler('login-page.js');

  for (const [nome, conteudo] of [['login.html', html], ['login.css', css], ['login-page.js', js]]) {
    const urlsExternas = conteudo.match(/https:\/\/[^\s'"`)]+/g) || [];
    for (const u of urlsExternas) {
      assert.match(u, /^https:\/\/www\.w3\.org\/2000\/svg$/, `${nome} contém URL externa proibida: ${u}`);
    }
    assert.doesNotMatch(conteudo, /fetch\(\s*['"`]https?:/i, `${nome} faz fetch para fora da origem`);
    assert.doesNotMatch(conteudo, /\b(prompt|alert|confirm)\s*\(/, `${nome} usa prompt/alert/confirm`);
    assert.doesNotMatch(conteudo, /ipapi|open-meteo/i, `${nome} ainda cita ipapi ou open-meteo`);
  }

  assert.doesNotMatch(html, /\bstyle\s*=/i, 'login.html não deve ter style= inline');
  assert.doesNotMatch(html, /\bon[a-z]+\s*=/i, 'login.html não deve ter on*= inline');
  assert.doesNotMatch(html, /#[0-9a-fA-F]{3,8}\b/, 'login.html não deve conter hex literal');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'login.css não deve conter hex literal');
  assert.doesNotMatch(html, /base\.css|themeToggleBtn|weatherPill/);
  assert.doesNotMatch(js, /fit_theme|themeToggleBtn|weather-/);

  // Fluxo WebAuthn novo: exige e-mail, usa login-options + login-verify com signature e remove chave antiga
  assert.match(html, /id="emailInput"[^>]*autocomplete="username"/);
  assert.match(html, /id="passwordInput"[^>]*autocomplete="current-password"/);
  assert.match(js, /\/api\/webauthn\/login-options/);
  assert.match(js, /\/api\/webauthn\/login-verify/);
  assert.match(js, /signature/);
  assert.doesNotMatch(js, /\/api\/biometric\//);
  assert.doesNotMatch(js, /localStorage\.getItem\(['"]fit_biometric_cred_id/);

  for (const id of [
    'loginForm', 'emailInput', 'passwordInput', 'submitBtn', 'togglePassBtn',
    'biometricBtn', 'academyPicker', 'academySelect', 'loginAlert', 'brandReturnLink'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `ID obrigatório ausente em login.html: ${id}`);
  }
});

test('fontes auto-hospedadas em todas as 6 páginas HTML e zero Google Fonts no frontend', () => {
  const paginas = ['index.html', 'login.html', 'admin.html', 'aluno.html', 'superadmin.html', 'funcionario.html'];
  for (const pg of paginas) {
    const html = ler(pg);
    assert.match(html, /<link\s+rel="stylesheet"\s+href="fonts\.css"\s*\/?>/, `${pg} não linka fonts.css`);
  }

  const todosArquivos = fs.readdirSync(PUBLIC).filter(f => /\.(html|css|js)$/i.test(f));
  for (const f of todosArquivos) {
    if (f === 'fonts.css') continue;
    const src = ler(f);
    assert.doesNotMatch(src, /googleapis|gstatic/i, `${f} ainda referencia googleapis ou gstatic`);
  }
});

test('login-page.js aplica classe de cena, atualiza texto e limpa fit_weather_city sem gravar localStorage', () => {
  const removed = [];
  const written = [];
  const classes = new Set(['scene-night']);
  const greetingText = { textContent: '' };
  const doc = {
    readyState: 'complete',
    documentElement: { classList: { toggle() {} } },
    body: {
      classList: {
        add(c) { classes.add(c); },
        remove(...list) { list.forEach(c => classes.delete(c)); },
        contains(c) { return classes.has(c); }
      }
    },
    getElementById(id) {
      if (id === 'sceneGreetingText') return greetingText;
      if (id === 'loginAlert') return { textContent: '', className: '' };
      return null;
    },
    addEventListener() {}
  };

  class FakeDate extends Date {
    constructor(...args) {
      super(args.length ? Date.UTC(...args) : '2026-11-29T09:00:00');
    }
    getHours() { return 9; }
  }

  const sandbox = {
    window: { location: { search: '', href: 'http://localhost:3130/login.html', pathname: '/login.html' }, history: { replaceState() {} } },
    document: doc,
    FG: { session: { purgeLegacy() {}, save() {} }, escapeHtml: (s) => s },
    localStorage: {
      getItem() { return null; },
      setItem(k, v) { written.push([k, v]); },
      removeItem(k) { removed.push(k); }
    },
    Date: FakeDate,
    fetch: () => { throw new Error('login não pode fazer fetch no boot'); }
  };
  vm.createContext(sandbox);
  vm.runInContext(ler('login-page.js'), sandbox, { filename: 'login-page.js' });

  assert.ok(removed.includes('fit_weather_city'), 'deve remover chave legada fit_weather_city');
  assert.equal(written.length, 0, 'não deve gravar nada no localStorage ao carregar');
  assert.ok(classes.has('scene-morning') && !classes.has('scene-night'));
  assert.equal(greetingText.textContent, 'Bom dia! Primeiros acessos e treinos do dia começando.');
});
