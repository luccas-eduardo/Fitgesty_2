/*
  Cronômetro do treino e timer de descanso são componentes SEPARADOS.
  Carrega frontend/public/aluno-treino.js num contexto vm com DOM mínimo e relógio
  controlável, então o comportamento é exercitado de verdade (não só lido como texto).
  Cenários: feliz, borda e erro.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUB = path.join(__dirname, '..', 'frontend', 'public');
const lerFront = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

const IDS = [
  'boxCronometroTreino', 'btnIniciarTreino', 'btnPausarTreino', 'btnZerarCronometro', 'cronometroDisplay',
  'boxDescansoTreino', 'btnPausarDescanso', 'btnCancelarDescanso', 'descansoDisplay', 'descansoAviso',
  'descansoLive', 'hojeTreinoAndamento'
];

function criarElemento(id) {
  const ouvintes = {};
  return {
    id,
    hidden: false,
    disabled: false,
    textContent: '',
    attrs: {},
    addEventListener(tipo, fn) { (ouvintes[tipo] = ouvintes[tipo] || []).push(fn); },
    getAttribute(n) { return this.attrs[n] == null ? null : this.attrs[n]; },
    setAttribute(n, v) { this.attrs[n] = String(v); },
    scrollIntoView() {},
    focus() {},
    async click() {
      if (this.disabled) return;
      for (const fn of ouvintes.click || []) await fn({ currentTarget: this });
    }
  };
}

// Monta o ambiente: relógio falso (Date.now + setInterval), sessionStorage e DOM mínimo.
function montar({ presencaAtiva = false, reqAlunoFalha = false } = {}) {
  const els = {};
  IDS.forEach((id) => { els[id] = criarElemento(id); });
  els.cronometroDisplay.hidden = true;
  els.btnPausarTreino.hidden = true;
  els.btnZerarCronometro.hidden = true;
  els.descansoDisplay.hidden = true;
  els.btnPausarDescanso.hidden = true;
  els.btnCancelarDescanso.hidden = true;
  els.descansoAviso.hidden = true;

  const botoesRest = [30, 60, 90, 120].map((s) => {
    const b = criarElemento('rest' + s);
    b.attrs['data-seg'] = String(s);
    return b;
  });

  let agora = 1_700_000_000_000;
  const intervalos = new Map();
  let seq = 0;
  const store = {};
  const vibracoes = [];
  const chamadas = [];
  const gravacoes = [];

  const ctx = {
    console,
    Date: { now: () => agora },
    Math, Number, String, Array, JSON, Promise, Set, Error,
    setInterval(fn) { seq += 1; intervalos.set(seq, fn); return seq; },
    clearInterval(id) { intervalos.delete(id); },
    sessionStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { gravacoes.push(k); store[k] = String(v); },
      removeItem: (k) => { gravacoes.push(k); delete store[k]; }
    },
    navigator: { vibrate: (p) => { vibracoes.push(p); return true; } },
    document: {
      readyState: 'complete',
      getElementById: (id) => els[id] || null,
      querySelectorAll: (sel) => (sel === '.fg-rest-btn' ? botoesRest : []),
      addEventListener() {},
      removeEventListener() {}
    },
    addEventListener() {},
    reqAluno: async (...args) => {
      chamadas.push(args);
      if (reqAlunoFalha) throw new Error('catraca indisponível');
      return { desde: 'agora', mensagem: 'Entrada registrada' };
    },
    renderPresencaHoje() {},
    showToast() {},
    __fgPresencaAtiva: presencaAtiva
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(lerFront('aluno-treino.js'), ctx, { filename: 'aluno-treino.js' });

  // avança o relógio em segundos, disparando os intervalos ativos a cada segundo
  function avancar(segundos) {
    for (let i = 0; i < segundos; i += 1) {
      agora += 1000;
      Array.from(intervalos.values()).forEach((fn) => fn());
    }
  }
  const cronStore = () => Object.keys(store).filter((k) => k.startsWith('fitgesty_treino_cron_'));
  return { els, botoesRest, ctx, avancar, store, vibracoes, chamadas, gravacoes, cronStore, intervalos };
}

// ── Estrutura do HTML: dois blocos distintos ────────────────────────────────
test('HTML: cronômetro e descanso são blocos separados, cada um com cabeçalho e controles próprios', () => {
  const html = lerFront('aluno.html');
  const i0 = html.indexOf('id="boxCronometroTreino"');
  const i1 = html.indexOf('id="boxDescansoTreino"');
  assert.ok(i0 > 0 && i1 > i0, 'dois blocos, cronômetro antes do descanso');
  const iFim = html.indexOf('id="fichaExerciciosBubbles"');
  const blocoCron = html.slice(i0, i1);
  const blocoRest = html.slice(i1, iFim);

  // cronômetro: só controles de cronômetro
  for (const id of ['btnIniciarTreino', 'btnPausarTreino', 'btnZerarCronometro', 'cronometroDisplay']) {
    assert.match(blocoCron, new RegExp('id="' + id + '"'), id + ' no bloco do cronômetro');
  }
  assert.doesNotMatch(blocoCron, /fg-rest-btn|descansoDisplay|btnPausarDescanso|btnCancelarDescanso/);
  assert.match(blocoCron, /<h[34][^>]*>\s*Cronômetro/);

  // descanso: só controles de descanso
  for (const id of ['btnPausarDescanso', 'btnCancelarDescanso', 'descansoDisplay', 'descansoAviso', 'descansoLive']) {
    assert.match(blocoRest, new RegExp('id="' + id + '"'), id + ' no bloco do descanso');
  }
  assert.equal((blocoRest.match(/class="[^"]*fg-rest-btn/g) || []).length, 4, '4 tempos de descanso');
  for (const s of ['30', '60', '90', '120']) assert.match(blocoRest, new RegExp('data-seg="' + s + '"'));
  assert.doesNotMatch(blocoRest, /btnIniciarTreino|btnPausarTreino|btnZerarCronometro|cronometroDisplay/);
  assert.match(blocoRest, /<h[34][^>]*>\s*Descanso/);
  assert.match(blocoRest, /Pausar descanso/);
  assert.match(blocoRest, /Cancelar descanso/);
  assert.match(blocoRest, /aria-live/);
});

test('HTML/CSS: sem handler ou style inline nos novos controles; estilos usam tokens', () => {
  const html = lerFront('aluno.html');
  assert.doesNotMatch(html, /\son(click|change|input|submit)=/);
  assert.doesNotMatch(html, /\sstyle="/);
  const css = lerFront('aluno-estilos.css');
  assert.match(css, /\.fg-cron-titulo\s*\{/);
  assert.match(css, /\.fg-timers\s*\{/);
  const bloco = css.slice(css.indexOf('.fg-timers'), css.indexOf('.fg-timers') + 900);
  assert.doesNotMatch(bloco, /#[0-9a-fA-F]{3,8}\b|rgb\(/, 'sem cor literal fora dos tokens');
});

// ── Cenário feliz ───────────────────────────────────────────────────────────
test('feliz (a): cronômetro pausa e continua sem afetar o descanso', async () => {
  const t = montar();
  await t.els.btnIniciarTreino.click();
  await t.botoesRest[1].click(); // 60 s
  t.avancar(5);
  assert.equal(t.els.cronometroDisplay.textContent, '00:05');
  assert.equal(t.els.descansoDisplay.textContent, '00:55');

  await t.els.btnPausarTreino.click(); // pausa cronômetro
  assert.equal(t.els.btnPausarTreino.textContent, 'Continuar cronômetro');
  t.avancar(10);
  assert.equal(t.els.cronometroDisplay.textContent, '00:05', 'cronômetro congelado');
  assert.equal(t.els.descansoDisplay.textContent, '00:45', 'descanso segue correndo');
  assert.equal(t.els.btnPausarDescanso.textContent, 'Pausar descanso', 'botão do descanso inalterado');

  await t.els.btnPausarTreino.click(); // continua
  t.avancar(3);
  assert.equal(t.els.cronometroDisplay.textContent, '00:08');
  assert.equal(t.els.descansoDisplay.textContent, '00:42');
});

test('feliz (b): descanso pausa, continua e cancela sem afetar o cronômetro', async () => {
  const t = montar();
  await t.els.btnIniciarTreino.click();
  await t.botoesRest[0].click(); // 30 s
  t.avancar(4);
  assert.equal(t.els.descansoDisplay.textContent, '00:26');
  assert.equal(t.els.btnPausarDescanso.hidden, false);
  assert.equal(t.els.btnCancelarDescanso.hidden, false);

  await t.els.btnPausarDescanso.click();
  assert.equal(t.els.btnPausarDescanso.textContent, 'Continuar descanso');
  t.avancar(10);
  assert.equal(t.els.descansoDisplay.textContent, '00:26', 'descanso congelado enquanto pausado');
  assert.equal(t.els.cronometroDisplay.textContent, '00:14', 'cronômetro segue correndo');
  assert.equal(t.els.btnPausarTreino.textContent, 'Pausar cronômetro');

  await t.els.btnPausarDescanso.click(); // continua do valor restante
  t.avancar(6);
  assert.equal(t.els.descansoDisplay.textContent, '00:20');
  assert.equal(t.els.btnPausarDescanso.textContent, 'Pausar descanso');

  await t.els.btnCancelarDescanso.click();
  assert.equal(t.els.descansoDisplay.hidden, true, 'display some ao cancelar');
  assert.equal(t.els.btnPausarDescanso.hidden, true);
  assert.equal(t.els.btnCancelarDescanso.hidden, true);
  t.avancar(5);
  assert.equal(t.els.cronometroDisplay.textContent, '00:25', 'cronômetro intacto');
  assert.equal(t.els.btnPausarTreino.hidden, false);
  assert.equal(t.els.descansoLive.textContent, '', 'cancelar não anuncia conclusão');
  assert.equal(t.vibracoes.length, 0, 'cancelar não vibra');
});

test('feliz (c): iniciar descanso não toca no sessionStorage nem no estado do cronômetro', async () => {
  const t = montar();
  // sem cronômetro: iniciar descanso não cria estado de cronômetro
  await t.botoesRest[2].click();
  assert.deepEqual(t.cronStore(), []);
  assert.deepEqual(t.gravacoes, [], 'nenhuma escrita no sessionStorage');
  assert.equal(t.els.cronometroDisplay.hidden, true);
  assert.equal(t.chamadas.length, 0, 'descanso não dispara presença');

  // com cronômetro rodando: valor salvo idêntico antes/depois, inclusive ao pausar/cancelar descanso
  await t.els.btnIniciarTreino.click();
  const antes = JSON.stringify(t.store);
  const escritas = t.gravacoes.length;
  await t.botoesRest[3].click();
  await t.els.btnPausarDescanso.click();
  await t.els.btnPausarDescanso.click();
  await t.els.btnCancelarDescanso.click();
  assert.equal(JSON.stringify(t.store), antes);
  assert.equal(t.gravacoes.length, escritas);
  assert.equal(t.chamadas.length, 1, 'só o Iniciar do cronômetro registra presença');
});

test('feliz (d): ao zerar o descanso vibra, anuncia e mostra o aviso', async () => {
  const t = montar();
  await t.botoesRest[0].click(); // 30 s
  t.avancar(29);
  assert.equal(t.vibracoes.length, 0);
  assert.equal(t.els.descansoDisplay.textContent, '00:01');
  t.avancar(1);
  assert.equal(t.els.descansoDisplay.textContent, '00:00');
  assert.equal(t.vibracoes.length, 1);
  assert.equal(t.els.descansoLive.textContent, 'Descanso concluído. Próxima série!');
  assert.equal(t.els.descansoAviso.textContent, 'Descanso concluído. Próxima série!');
  assert.equal(t.els.descansoAviso.hidden, false);
  assert.equal(t.els.btnPausarDescanso.hidden, true, 'sem pausar/cancelar após concluir');
  assert.equal(t.els.btnCancelarDescanso.hidden, true);
  t.avancar(5);
  assert.equal(t.vibracoes.length, 1, 'vibra uma única vez');
});

test('feliz: Zerar cronômetro limpa o cronômetro e não mexe no descanso', async () => {
  const t = montar();
  await t.els.btnIniciarTreino.click();
  await t.botoesRest[1].click();
  t.avancar(7);
  assert.equal(t.els.btnZerarCronometro.hidden, false);
  await t.els.btnZerarCronometro.click();
  assert.deepEqual(t.cronStore(), []);
  assert.equal(t.els.cronometroDisplay.hidden, true);
  assert.equal(t.els.btnIniciarTreino.hidden, false);
  assert.equal(t.els.btnPausarTreino.hidden, true);
  assert.equal(t.els.btnZerarCronometro.hidden, true);
  t.avancar(3);
  assert.equal(t.els.descansoDisplay.textContent, '00:50', 'descanso continua');
});

test('feliz: iniciar presença ENTRADA no Iniciar do cronômetro', async () => {
  const t = montar();
  await t.els.btnIniciarTreino.click();
  assert.equal(t.chamadas.length, 1);
  assert.equal(t.chamadas[0][0], '/api/catraca/passagem');
  assert.equal(t.chamadas[0][2].tipo, 'ENTRADA');
  assert.equal(t.els.btnIniciarTreino.hidden, true);
  assert.equal(t.els.btnPausarTreino.hidden, false);
  assert.equal(t.els.btnZerarCronometro.hidden, false);
});

// ── Borda ───────────────────────────────────────────────────────────────────
test('borda: novo descanso durante outro reinicia do tempo escolhido e não acumula intervalos', async () => {
  const t = montar();
  await t.botoesRest[1].click(); // 60
  t.avancar(20);
  await t.botoesRest[0].click(); // 30
  assert.equal(t.els.descansoDisplay.textContent, '00:30');
  assert.equal(t.intervalos.size, 1, 'apenas um intervalo de descanso vivo');
  t.avancar(1);
  assert.equal(t.els.descansoDisplay.textContent, '00:29');
});

test('borda: iniciar novo descanso estando pausado volta a correr e restaura o rótulo', async () => {
  const t = montar();
  await t.botoesRest[1].click();
  await t.els.btnPausarDescanso.click();
  await t.botoesRest[2].click(); // 90
  assert.equal(t.els.btnPausarDescanso.textContent, 'Pausar descanso');
  t.avancar(2);
  assert.equal(t.els.descansoDisplay.textContent, '01:28');
});

test('borda: descanso pausado não conclui nem vibra, mesmo com muito tempo passando', async () => {
  const t = montar();
  await t.botoesRest[0].click();
  t.avancar(5);
  await t.els.btnPausarDescanso.click();
  t.avancar(300);
  assert.equal(t.els.descansoDisplay.textContent, '00:25');
  assert.equal(t.vibracoes.length, 0);
  assert.equal(t.intervalos.size, 0, 'sem intervalo rodando enquanto pausado');
});

test('borda: sem navigator.vibrate o descanso ainda anuncia ao concluir', async () => {
  const t = montar();
  t.ctx.navigator.vibrate = undefined;
  await t.botoesRest[0].click();
  t.avancar(30);
  assert.equal(t.els.descansoLive.textContent, 'Descanso concluído. Próxima série!');
});

test('borda (f): finalizar com cronômetro parado usa obterMinutosCronometro; sem cronômetro retorna null', async () => {
  const t = montar();
  const api = t.ctx.FGAlunoTreino;
  assert.equal(api.obterMinutosCronometro(), null, 'sem cronômetro, null (cai na duração manual)');

  await t.els.btnIniciarTreino.click();
  t.avancar(125); // 2m05s -> 2 min
  await t.els.btnPausarTreino.click();
  t.avancar(3600); // pausado: tempo não conta
  assert.equal(api.obterMinutosCronometro(), 2);

  // descanso em paralelo não altera os minutos
  await t.botoesRest[3].click();
  await t.els.btnPausarDescanso.click();
  await t.els.btnCancelarDescanso.click();
  assert.equal(api.obterMinutosCronometro(), 2);

  // limites: mínimo 1 min e teto 300 min
  api.limparCronometro();
  assert.equal(api.obterMinutosCronometro(), null);
  await t.els.btnIniciarTreino.click();
  t.avancar(5);
  assert.equal(api.obterMinutosCronometro(), 1);
});

test('borda: limparCronometro (usado ao finalizar) zera só o cronômetro, descanso segue', async () => {
  const t = montar();
  await t.els.btnIniciarTreino.click();
  await t.botoesRest[1].click();
  t.ctx.FGAlunoTreino.limparCronometro();
  assert.deepEqual(t.cronStore(), []);
  t.avancar(2);
  assert.equal(t.els.descansoDisplay.textContent, '00:58');
});

// ── Erro ────────────────────────────────────────────────────────────────────
test('erro (e): pausar/cancelar descanso sem descanso ativo não quebra nem altera nada', async () => {
  const t = montar();
  await t.els.btnPausarDescanso.click();
  await t.els.btnCancelarDescanso.click();
  assert.equal(t.els.descansoDisplay.hidden, true);
  assert.equal(t.els.descansoLive.textContent, '');
  assert.equal(t.vibracoes.length, 0);
  assert.deepEqual(t.gravacoes, []);
  assert.equal(t.intervalos.size, 0);
});

test('erro: pausar/zerar cronômetro sem cronômetro ativo não quebra', async () => {
  const t = montar();
  await t.els.btnPausarTreino.click();
  await t.els.btnZerarCronometro.click();
  assert.deepEqual(t.cronStore(), []);
  assert.equal(t.els.cronometroDisplay.hidden, true);
  assert.equal(t.els.btnIniciarTreino.hidden, false);
});

test('erro: falha na presença não inicia o cronômetro e não afeta o descanso', async () => {
  const t = montar({ reqAlunoFalha: true });
  await t.botoesRest[1].click();
  await t.els.btnIniciarTreino.click();
  assert.deepEqual(t.cronStore(), []);
  assert.equal(t.els.btnIniciarTreino.disabled, false, 'botão reabilitado');
  assert.equal(t.els.cronometroDisplay.hidden, true);
  t.avancar(1);
  assert.equal(t.els.descansoDisplay.textContent, '00:59');
});

test('erro: cancelar depois de concluir esconde o aviso sem vibrar de novo', async () => {
  const t = montar();
  await t.botoesRest[0].click();
  t.avancar(30);
  assert.equal(t.vibracoes.length, 1);
  assert.equal(t.els.btnCancelarDescanso.hidden, true);
  // um novo descanso limpa o aviso anterior
  await t.botoesRest[1].click();
  assert.equal(t.els.descansoAviso.hidden, true);
  assert.equal(t.els.descansoLive.textContent, '');
});
