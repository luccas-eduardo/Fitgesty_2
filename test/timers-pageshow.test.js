/*
  Cronômetro e descanso religam no pageshow (voltar à aba/bfcache) depois de parar no pagehide.
  Carrega frontend/public/aluno-treino.js num contexto vm com DOM mínimo e relógio controlável.
  Cenários: feliz, borda e erro.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'aluno-treino.js'), 'utf8');
const IDS = [
  'boxCronometroTreino', 'btnIniciarTreino', 'btnPausarTreino', 'btnZerarCronometro', 'cronometroDisplay',
  'boxDescansoTreino', 'btnPausarDescanso', 'btnCancelarDescanso', 'descansoDisplay', 'descansoAviso',
  'descansoLive', 'hojeTreinoAndamento'
];

function elemento(id) {
  const ouvintes = {};
  return {
    id, hidden: false, disabled: false, textContent: '', attrs: {},
    addEventListener(t, fn) { (ouvintes[t] = ouvintes[t] || []).push(fn); },
    getAttribute(n) { return this.attrs[n] == null ? null : this.attrs[n]; },
    scrollIntoView() {}, focus() {},
    async click() { for (const fn of ouvintes.click || []) await fn({ currentTarget: this }); }
  };
}

function montar({ cron = null } = {}) {
  const els = {};
  IDS.forEach((id) => { els[id] = elemento(id); });
  const botoes = [30, 60].map((s) => { const b = elemento('rest' + s); b.attrs['data-seg'] = String(s); return b; });
  let agora = 1_700_000_000_000;
  const intervalos = new Map();
  let seq = 0;
  const store = {};
  const eventos = {};
  if (cron) store.fitgesty_treino_cron_default = JSON.stringify(cron);
  const ctx = {
    console, Date: { now: () => agora }, Math, Number, String, Array, JSON, Promise, Set, Error,
    setInterval(fn) { seq += 1; intervalos.set(seq, fn); return seq; },
    clearInterval(id) { intervalos.delete(id); },
    sessionStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; }
    },
    navigator: { vibrate: () => true },
    document: {
      readyState: 'complete',
      getElementById: (id) => els[id] || null,
      querySelectorAll: (sel) => (sel === '.fg-rest-btn' ? botoes : []),
      addEventListener() {}, removeEventListener() {}
    },
    addEventListener(tipo, fn) { (eventos[tipo] = eventos[tipo] || []).push(fn); },
    reqAluno: async () => ({}), renderPresencaHoje() {}, showToast() {}, __fgPresencaAtiva: true
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx, { filename: 'aluno-treino.js' });
  const disparar = (tipo) => (eventos[tipo] || []).forEach((fn) => fn({ persisted: true }));
  const avancar = (s) => {
    for (let i = 0; i < s; i += 1) { agora += 1000; Array.from(intervalos.values()).forEach((fn) => fn()); }
  };
  return { els, botoes, intervalos, disparar, avancar, eventos, store };
}

test('feliz: pagehide para os timers e pageshow religa cronômetro e descanso ativos', async () => {
  const t = montar();
  await t.els.btnIniciarTreino.click();
  await t.botoes[1].click(); // descanso de 60 s
  assert.equal(t.intervalos.size, 2);
  t.disparar('pagehide');
  assert.equal(t.intervalos.size, 0, 'pagehide para tudo');
  t.disparar('pageshow');
  assert.equal(t.intervalos.size, 2, 'pageshow religa cronômetro e descanso');
  const antes = t.els.descansoDisplay.textContent;
  t.avancar(3);
  assert.notEqual(t.els.descansoDisplay.textContent, antes, 'descanso voltou a contar');
  assert.equal(t.els.cronometroDisplay.textContent, '00:03');
});

test('borda: cronômetro pausado e descanso pausado/inexistente não são religados', async () => {
  const t = montar({ cron: { running: false, startedAtMs: null, elapsedMs: 5000 } });
  t.disparar('pageshow');
  assert.equal(t.intervalos.size, 0, 'cronômetro pausado e sem descanso: nada a religar');

  await t.botoes[0].click();
  await t.els.btnPausarDescanso.click(); // descanso pausado
  t.disparar('pagehide');
  t.disparar('pageshow');
  assert.equal(t.intervalos.size, 0, 'descanso pausado continua pausado');
  const congelado = t.els.descansoDisplay.textContent;
  t.avancar(5);
  assert.equal(t.els.descansoDisplay.textContent, congelado);
});

test('erro: pageshow repetido não duplica intervalos e estado corrompido não quebra', async () => {
  const t = montar();
  await t.els.btnIniciarTreino.click();
  await t.botoes[0].click();
  t.disparar('pageshow');
  t.disparar('pageshow');
  assert.equal(t.intervalos.size, 2, 'sem timers duplicados');

  const lixo = montar({ cron: null });
  lixo.store.fitgesty_treino_cron_default = '{não é json';
  assert.doesNotThrow(() => lixo.disparar('pageshow'));
  assert.equal(lixo.intervalos.size, 0);
});
