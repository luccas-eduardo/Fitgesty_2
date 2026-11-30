/*
  Parallax das faixas fotográficas da landing page (Onda 13, ADR-016).
  - Só liga o cálculo enquanto a faixa está visível (IntersectionObserver).
  - Um único listener de rolagem passivo; no máximo um requestAnimationFrame por quadro.
  - Só grava a variável CSS --fg-parallax-y (a imagem usa translate3d): sem top, margin nem cssText.
  - Movimento reduzido: o script nem registra o listener e a imagem fica parada.
*/
(function initParallaxLanding() {
  'use strict';

  var consultaReduzido = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  if (consultaReduzido && consultaReduzido.matches) return;
  if (typeof IntersectionObserver === 'undefined') return;

  var FATOR_DESKTOP = 0.25;
  var FATOR_CELULAR = 0.12;
  var consultaCelular = window.matchMedia ? window.matchMedia('(max-width: 767px)') : null;

  var faixas = [];
  var visiveis = [];
  var agendado = false;
  var ligado = false;

  function fatorBase() {
    return consultaCelular && consultaCelular.matches ? FATOR_CELULAR : FATOR_DESKTOP;
  }

  function limitar(valor, folga) {
    return Math.max(-folga, Math.min(folga, valor));
  }

  // Lê todas as medidas antes de escrever, para não forçar layout a cada faixa.
  function atualizar() {
    agendado = false;
    var altura = window.innerHeight || document.documentElement.clientHeight;
    var fator = fatorBase();
    var calculos = [];

    visiveis.forEach(function (faixa) {
      var caixa = faixa.host.getBoundingClientRect();
      var folga = (faixa.img.offsetHeight - faixa.host.offsetHeight) / 2;
      if (folga <= 0) return;
      // Percurso total da faixa pela tela: da entrada embaixo até a saída em cima.
      var percurso = (altura + caixa.height) / 2;
      // O fator nunca passa do que a folga da imagem aguenta: assim a borda nunca aparece.
      var efetivo = Math.min(fator, folga / percurso);
      var deslocamento = (caixa.top + caixa.height / 2 - altura / 2) * -efetivo;
      calculos.push({ img: faixa.img, y: limitar(deslocamento, folga) });
    });

    calculos.forEach(function (c) {
      c.img.style.setProperty('--fg-parallax-y', c.y.toFixed(1) + 'px');
    });
  }

  function agendar() {
    if (agendado || !visiveis.length) return;
    agendado = true;
    window.requestAnimationFrame(atualizar);
  }

  function ligar() {
    if (ligado) return;
    ligado = true;
    window.addEventListener('scroll', agendar, { passive: true });
    window.addEventListener('resize', agendar, { passive: true });
  }

  function desligar() {
    if (!ligado) return;
    ligado = false;
    window.removeEventListener('scroll', agendar, { passive: true });
    window.removeEventListener('resize', agendar, { passive: true });
  }

  function reiniciarImagens() {
    faixas.forEach(function (faixa) {
      faixa.img.style.removeProperty('--fg-parallax-y');
    });
  }

  function iniciar() {
    var hosts = Array.prototype.slice.call(document.querySelectorAll('[data-lp-parallax]'));
    hosts.forEach(function (host) {
      var img = host.querySelector('.lp-parallax-img');
      if (img) faixas.push({ host: host, img: img });
    });
    if (!faixas.length) return;

    var observador = new IntersectionObserver(function (entradas) {
      entradas.forEach(function (entrada) {
        var faixa = faixas.filter(function (f) { return f.host === entrada.target; })[0];
        if (!faixa) return;
        var indice = visiveis.indexOf(faixa);
        if (entrada.isIntersecting && indice === -1) visiveis.push(faixa);
        if (!entrada.isIntersecting && indice !== -1) visiveis.splice(indice, 1);
      });
      if (visiveis.length) ligar(); else desligar();
      agendar();
    }, { rootMargin: '10% 0px' });

    faixas.forEach(function (faixa) { observador.observe(faixa.host); });

    // Se a pessoa ativar "reduzir movimento" com a página aberta, a imagem para na hora.
    if (consultaReduzido && consultaReduzido.addEventListener) {
      consultaReduzido.addEventListener('change', function () {
        if (!consultaReduzido.matches) return;
        observador.disconnect();
        visiveis.length = 0;
        desligar();
        reiniciarImagens();
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar);
  } else {
    iniciar();
  }
})();
