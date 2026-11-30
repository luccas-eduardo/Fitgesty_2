/*
  FitGesty — aluno-treino.js (Onda 10: B5 Frequência, B6 Histórico em painel lateral,
  B7 Cronômetro, descanso e presença automática). Carregar após aluno.js.
*/
(function (global) {
  'use strict';

  var cronTimerId = null;
  var restTimerId = null;
  var restRestante = 0;
  var prevFocoDrawer = null;

  function uidSessao() {
    return (global.FG && global.FG.session && global.FG.session.get('fit_user_id')) || 'default';
  }
  function chaveCron() { return 'fitgesty_treino_cron_' + uidSessao(); }

  function lerCron() {
    try {
      var raw = global.sessionStorage ? global.sessionStorage.getItem(chaveCron()) : null;
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }

  function salvarCron(st) {
    try {
      if (!global.sessionStorage) return;
      if (!st) global.sessionStorage.removeItem(chaveCron());
      else global.sessionStorage.setItem(chaveCron(), JSON.stringify(st));
    } catch (_) {}
  }

  function formatarMmSs(msTotal) {
    var segs = Math.max(0, Math.floor(msTotal / 1000));
    var min = Math.floor(segs / 60);
    var seg = segs % 60;
    return String(min).padStart(2, '0') + ':' + String(seg).padStart(2, '0');
  }

  function calcularDecorridoMs(st) {
    if (!st) return 0;
    var acum = Number(st.elapsedMs || 0);
    if (st.running && st.startedAtMs) return acum + Math.max(0, Date.now() - Number(st.startedAtMs));
    return acum;
  }

  function atualizarHojeAndamento(st, ms) {
    var el = document.getElementById('hojeTreinoAndamento');
    if (!el) return;
    if (!st) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.hidden = false;
    el.textContent = (st.running ? 'Treino em andamento' : 'Treino pausado') + ' · ' + formatarMmSs(ms);
  }

  function renderCronometro() {
    var st = lerCron();
    var ms = calcularDecorridoMs(st);
    var disp = document.getElementById('cronometroDisplay');
    var btnIni = document.getElementById('btnIniciarTreino');
    var btnPausa = document.getElementById('btnPausarTreino');
    var btnZerar = document.getElementById('btnZerarCronometro');
    var ativo = Boolean(st);
    if (disp) {
      disp.hidden = !ativo;
      disp.textContent = formatarMmSs(ms);
    }
    if (btnIni) btnIni.hidden = ativo;
    if (btnPausa) {
      btnPausa.hidden = !ativo;
      btnPausa.textContent = st && st.running ? 'Pausar cronômetro' : 'Continuar cronômetro';
    }
    if (btnZerar) btnZerar.hidden = !ativo;
    atualizarHojeAndamento(st, ms);
  }

  function pararTickCron() {
    if (cronTimerId) {
      clearInterval(cronTimerId);
      cronTimerId = null;
    }
  }

  function iniciarTickCron() {
    pararTickCron();
    renderCronometro();
    var st = lerCron();
    if (st && st.running) {
      cronTimerId = setInterval(renderCronometro, 1000);
    }
  }

  async function iniciarTreinoComPresenca() {
    var btn = document.getElementById('btnIniciarTreino');
    if (btn) btn.disabled = true;
    try {
      if (!global.__fgPresencaAtiva) {
        var res = await global.reqAluno('/api/catraca/passagem', 'POST', { tipo: 'ENTRADA' });
        if (typeof global.renderPresencaHoje === 'function') {
          global.renderPresencaHoje({ presente: true, desde: res && res.desde });
        }
        if (res && res.mensagem) global.showToast(res.mensagem);
      }
      salvarCron({ running: true, startedAtMs: Date.now(), elapsedMs: 0 });
      iniciarTickCron();
    } catch (err) {
      global.showToast((err && err.message) || 'Não foi possível iniciar o treino.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function alternarPausaTreino() {
    var st = lerCron();
    if (!st) return;
    if (st.running) {
      st.elapsedMs = calcularDecorridoMs(st);
      st.running = false;
      st.startedAtMs = null;
      salvarCron(st);
      pararTickCron();
      renderCronometro();
    } else {
      st.running = true;
      st.startedAtMs = Date.now();
      salvarCron(st);
      iniciarTickCron();
    }
  }

  function limparCronometro() {
    pararTickCron();
    salvarCron(null);
    renderCronometro();
  }

  function obterMinutosCronometro() {
    var st = lerCron();
    if (!st) return null;
    return Math.max(1, Math.min(300, Math.round(calcularDecorridoMs(st) / 60000)));
  }

  // ── B7: Timer de descanso (independente do cronômetro; estado só em memória) ──
  var restPausado = false;
  var restAtivo = false;

  function pararDescanso() {
    if (restTimerId) {
      clearInterval(restTimerId);
      restTimerId = null;
    }
  }

  function anunciarDescanso(msg) {
    var live = document.getElementById('descansoLive');
    var aviso = document.getElementById('descansoAviso');
    if (aviso) {
      aviso.textContent = msg;
      aviso.hidden = !msg;
    }
    if (live) live.textContent = msg || '';
  }

  function renderDescanso() {
    var disp = document.getElementById('descansoDisplay');
    var btnPausa = document.getElementById('btnPausarDescanso');
    var btnCancela = document.getElementById('btnCancelarDescanso');
    if (disp) disp.textContent = formatarMmSs(Math.max(0, restRestante) * 1000);
    if (btnPausa) {
      btnPausa.hidden = !restAtivo;
      btnPausa.textContent = restPausado ? 'Continuar descanso' : 'Pausar descanso';
    }
    if (btnCancela) btnCancela.hidden = !restAtivo;
  }

  function tickDescanso() {
    restRestante -= 1;
    if (restRestante > 0) {
      renderDescanso();
      return;
    }
    restRestante = 0;
    pararDescanso();
    restAtivo = false;
    restPausado = false;
    renderDescanso();
    if (global.navigator && typeof global.navigator.vibrate === 'function') {
      try { global.navigator.vibrate([150, 80, 150]); } catch (_) {}
    }
    anunciarDescanso('Descanso concluído. Próxima série!');
  }

  function iniciarDescanso(segundos) {
    pararDescanso();
    restRestante = Math.max(1, Number(segundos) || 60);
    restAtivo = true;
    restPausado = false;
    anunciarDescanso('');
    var disp = document.getElementById('descansoDisplay');
    if (disp) disp.hidden = false;
    renderDescanso();
    restTimerId = setInterval(tickDescanso, 1000);
  }

  function alternarPausaDescanso() {
    if (!restAtivo) return;
    if (restPausado) {
      restPausado = false;
      restTimerId = setInterval(tickDescanso, 1000);
    } else {
      restPausado = true;
      pararDescanso();
    }
    renderDescanso();
  }

  function cancelarDescanso() {
    if (!restAtivo) return;
    pararDescanso();
    restAtivo = false;
    restPausado = false;
    restRestante = 0;
    anunciarDescanso('');
    var disp = document.getElementById('descansoDisplay');
    if (disp) disp.hidden = true;
    renderDescanso();
  }

  // ── B5: Frequência em quadrados (5 semanas x 7 dias, segunda a domingo) ──
  var DIAS_SEMANA_CURTO = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];

  function isoLocalDeData(dt) {
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
  }

  function renderFrequencia(diasAtivos, streak) {
    var grid = document.getElementById('freqGrid5Semanas');
    var resumoEl = document.getElementById('freqResumoTexto');
    if (!grid) return;

    var conjunto = new Set(Array.isArray(diasAtivos) ? diasAtivos : []);
    var hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    var hojeIso = isoLocalDeData(hoje);

    var idxSemanaHoje = (hoje.getDay() + 6) % 7; // Segunda = 0 .. Domingo = 6
    var domingoAtual = new Date(hoje);
    domingoAtual.setDate(hoje.getDate() + (6 - idxSemanaHoje));

    var inicioGrid = new Date(domingoAtual);
    inicioGrid.setDate(domingoAtual.getDate() - 34); // 5 semanas = 35 dias

    grid.textContent = '';
    var totalMarcados = 0;

    for (var i = 0; i < 35; i += 1) {
      var dia = new Date(inicioGrid);
      dia.setDate(inicioGrid.getDate() + i);
      var iso = isoLocalDeData(dia);
      var ddMm = String(dia.getDate()).padStart(2, '0') + '/' + String(dia.getMonth() + 1).padStart(2, '0');
      var nomeDia = DIAS_SEMANA_CURTO[i % 7];
      var futuro = iso > hojeIso;
      var ehHoje = iso === hojeIso;
      var treinou = !futuro && conjunto.has(iso);
      if (treinou) totalMarcados += 1;

      var cel = document.createElement('div');
      cel.className = 'fg-freq-cell' + (treinou ? ' done' : '') + (ehHoje ? ' today' : '') + (futuro ? ' future' : '');
      var estado = futuro ? 'dia futuro' : (treinou ? 'treinou' : 'sem registro');
      cel.setAttribute('aria-label', nomeDia + ', ' + ddMm + ': ' + estado);
      cel.setAttribute('title', nomeDia + ', ' + ddMm + ' — ' + estado);
      if (treinou) {
        var check = document.createElement('span');
        check.className = 'fg-freq-check';
        check.textContent = '✓';
        check.setAttribute('aria-hidden', 'true');
        cel.appendChild(check);
      }
      grid.appendChild(cel);
    }

    if (resumoEl) {
      var seq = Number(streak || 0);
      resumoEl.textContent = totalMarcados + ' dia' + (totalMarcados === 1 ? '' : 's') +
        ' treinado' + (totalMarcados === 1 ? '' : 's') + ' nas últimas 5 semanas · sequência atual: ' +
        seq + ' dia' + (seq === 1 ? '' : 's');
    }
  }

  // ── B6: Painel lateral de histórico de treinos ────────────────────────────
  function formatarDataHistorico(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    var sem = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][d.getDay()];
    return sem + ', ' + String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0');
  }

  function renderListaHistorico(lista) {
    var box = document.getElementById('listaHistoricoDrawer');
    if (!box) return;
    box.textContent = '';
    if (!Array.isArray(lista) || lista.length === 0) {
      var vazio = document.createElement('p');
      vazio.className = 'fg-card-sub';
      vazio.textContent = 'Nenhum treino registrado ainda.';
      box.appendChild(vazio);
      return;
    }

    lista.forEach(function (t) {
      var card = document.createElement('article');
      card.className = 'fg-hist-item';

      var topo = document.createElement('div');
      topo.className = 'fg-hist-top';
      var dataSpan = document.createElement('span');
      dataSpan.className = 'fg-hist-date';
      dataSpan.textContent = formatarDataHistorico(t.dataHora || t.created_at);
      var badges = document.createElement('div');
      badges.className = 'fg-hist-badges';
      var bMin = document.createElement('span');
      bMin.className = 'fg-badge blue';
      bMin.textContent = Number(t.minutos || 0) + ' min';
      var bXp = document.createElement('span');
      bXp.className = 'fg-badge green';
      bXp.textContent = '+' + Number(t.xp || 0) + ' XP';
      badges.appendChild(bMin);
      badges.appendChild(bXp);
      topo.appendChild(dataSpan);
      topo.appendChild(badges);

      var foco = document.createElement('h4');
      foco.className = 'fg-hist-foco';
      foco.textContent = t.tipo || 'Treino';

      card.appendChild(topo);
      card.appendChild(foco);

      var exs = Array.isArray(t.exercicios) ? t.exercicios : [];
      if (exs.length > 0) {
        var ul = document.createElement('ul');
        ul.className = 'fg-hist-ex-list';
        exs.forEach(function (ex) {
          var li = document.createElement('li');
          li.textContent = ex.nome + (ex.series ? ' (' + ex.series + ')' : '');
          ul.appendChild(li);
        });
        card.appendChild(ul);
      }

      box.appendChild(card);
    });
  }

  function fecharHistorico() {
    var drawer = document.getElementById('drawerHistoricoTreinos');
    var backdrop = document.getElementById('drawerHistoricoBackdrop');
    if (drawer) drawer.hidden = true;
    if (backdrop) backdrop.hidden = true;
    document.removeEventListener('keydown', onDrawerKeydown);
    if (prevFocoDrawer && typeof prevFocoDrawer.focus === 'function') {
      prevFocoDrawer.focus();
      prevFocoDrawer = null;
    }
  }

  function onDrawerKeydown(ev) {
    var drawer = document.getElementById('drawerHistoricoTreinos');
    if (!drawer || drawer.hidden) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      fecharHistorico();
      return;
    }
    if (ev.key === 'Tab') {
      var focaveis = Array.prototype.slice.call(
        drawer.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
      ).filter(function (el) { return !el.disabled && !el.hidden; });
      if (!focaveis.length) return;
      var primeiro = focaveis[0];
      var ultimo = focaveis[focaveis.length - 1];
      if (ev.shiftKey && document.activeElement === primeiro) {
        ev.preventDefault();
        ultimo.focus();
      } else if (!ev.shiftKey && document.activeElement === ultimo) {
        ev.preventDefault();
        primeiro.focus();
      }
    }
  }

  async function abrirHistorico(trigger) {
    prevFocoDrawer = trigger || document.activeElement;
    var drawer = document.getElementById('drawerHistoricoTreinos');
    var backdrop = document.getElementById('drawerHistoricoBackdrop');
    var box = document.getElementById('listaHistoricoDrawer');
    if (backdrop) backdrop.hidden = false;
    if (drawer) drawer.hidden = false;
    if (box) box.textContent = 'Carregando treinos...';
    document.addEventListener('keydown', onDrawerKeydown);
    document.getElementById('btnFecharHistoricoDrawer')?.focus();
    try {
      var treinos = await global.reqAluno('/api/aluno/treinos?limit=30');
      renderListaHistorico(treinos);
    } catch (err) {
      if (box) box.textContent = (err && err.message) || 'Erro ao carregar o histórico.';
    }
  }

  function bindEventos() {
    document.getElementById('btnIniciarTreino')?.addEventListener('click', iniciarTreinoComPresenca);
    document.getElementById('btnPausarTreino')?.addEventListener('click', alternarPausaTreino);
    document.getElementById('btnZerarCronometro')?.addEventListener('click', limparCronometro);
    document.getElementById('btnPausarDescanso')?.addEventListener('click', alternarPausaDescanso);
    document.getElementById('btnCancelarDescanso')?.addEventListener('click', cancelarDescanso);
    document.querySelectorAll('.fg-rest-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        iniciarDescanso(Number(btn.getAttribute('data-seg') || 60));
      });
    });

    document.getElementById('btnAbrirHistoricoKpi')?.addEventListener('click', function (ev) { abrirHistorico(ev.currentTarget); });
    document.getElementById('btnAbrirHistoricoPerfil')?.addEventListener('click', function (ev) { abrirHistorico(ev.currentTarget); });
    document.getElementById('btnFecharHistoricoDrawer')?.addEventListener('click', fecharHistorico);
    document.getElementById('drawerHistoricoBackdrop')?.addEventListener('click', fecharHistorico);

    document.getElementById('btnKpiMinutosHoje')?.addEventListener('click', function () {
      if (typeof global.switchAlunoView === 'function') global.switchAlunoView('aluno-view-inicio');
      document.getElementById('boxCronometroTreino')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    global.addEventListener('pagehide', function () {
      pararTickCron();
      pararDescanso();
    });

    // Voltar à aba (ou restaurar do cache de navegação) religa o que estava rodando.
    global.addEventListener('pageshow', function () {
      iniciarTickCron(); // lê o sessionStorage e só liga o tick se o treino estiver rodando
      if (restAtivo && !restPausado) {
        pararDescanso(); // nunca duplica o intervalo
        restTimerId = setInterval(tickDescanso, 1000);
      }
    });

    iniciarTickCron();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEventos);
  } else {
    bindEventos();
  }

  global.FGAlunoTreino = {
    renderFrequencia: renderFrequencia,
    obterMinutosCronometro: obterMinutosCronometro,
    limparCronometro: limparCronometro,
    abrirHistorico: abrirHistorico,
    fecharHistorico: fecharHistorico,
    atualizarHojeAndamento: function () { renderCronometro(); }
  };
})(window);
