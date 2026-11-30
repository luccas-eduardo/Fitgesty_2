/*
  FitGesty — fg-acoes.js (Onda 9)
  Delegação de ações da interface sem handlers inline (a CSP não permite 'unsafe-inline').

  Marcação nos elementos gerados pelo JS:
    data-acao="nome"          executa no clique
    data-acao-change="nome"   executa na mudança de valor (recebe o novo valor)
    data-acao-tecla="nome"    executa com Enter ou Espaço (teclado)
    data-arg / data-arg2 / data-arg3   argumentos (sempre texto)

  Só executa funções registradas com FGAcoes.registrar(); nunca busca globais pelo nome.
*/
(function (global) {
  'use strict';

  var registro = Object.create(null);

  function registrar(mapa) {
    Object.keys(mapa || {}).forEach(function (nome) {
      registro[nome] = mapa[nome];
    });
  }

  function executar(nome, el, valor) {
    var fn = registro[nome];
    if (typeof fn !== 'function') {
      console.error('[FGAcoes] ação não registrada: ' + nome);
      return;
    }
    fn(el, valor);
  }

  function mais(ev, seletor) {
    var alvo = ev.target;
    return alvo && alvo.closest ? alvo.closest(seletor) : null;
  }

  document.addEventListener('click', function (ev) {
    var el = mais(ev, '[data-acao]');
    if (el) executar(el.getAttribute('data-acao'), el);
  });

  document.addEventListener('change', function (ev) {
    var el = mais(ev, '[data-acao-change]');
    if (el) executar(el.getAttribute('data-acao-change'), el, el.value);
  });

  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    var el = mais(ev, '[data-acao-tecla]');
    if (!el) return;
    ev.preventDefault();
    executar(el.getAttribute('data-acao-tecla'), el);
  });

  function confirmar(mensagem, rotuloConfirmar) {
    return new Promise(function (resolve) {
      var prevFoco = document.activeElement;
      var fundo = document.createElement('div');
      fundo.className = 'fg-confirm-backdrop';
      fundo.setAttribute('role', 'dialog');
      fundo.setAttribute('aria-modal', 'true');
      fundo.setAttribute('aria-label', 'Confirmar ação');

      var caixa = document.createElement('div');
      caixa.className = 'fg-confirm-card';

      var texto = document.createElement('p');
      texto.className = 'fg-confirm-msg';
      texto.textContent = String(mensagem || 'Deseja continuar? Esta ação não pode ser desfeita.');

      var acoes = document.createElement('div');
      acoes.className = 'fg-acoes fg-confirm-actions';

      var btnCancelar = document.createElement('button');
      btnCancelar.type = 'button';
      btnCancelar.className = 'fg-btn fg-btn-outline';
      btnCancelar.textContent = 'Cancelar';

      var btnOk = document.createElement('button');
      btnOk.type = 'button';
      btnOk.className = 'fg-btn fg-btn-danger';
      btnOk.textContent = rotuloConfirmar || 'Excluir';

      function fechar(res) {
        document.removeEventListener('keydown', onKey);
        if (fundo.parentNode) fundo.parentNode.removeChild(fundo);
        if (prevFoco && typeof prevFoco.focus === 'function') prevFoco.focus();
        resolve(res);
      }

      function onKey(ev) {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          fechar(false);
        } else if (ev.key === 'Tab') {
          if (document.activeElement === btnOk && !ev.shiftKey) {
            ev.preventDefault();
            btnCancelar.focus();
          } else if (document.activeElement === btnCancelar && ev.shiftKey) {
            ev.preventDefault();
            btnOk.focus();
          }
        }
      }

      btnCancelar.addEventListener('click', function () { fechar(false); });
      btnOk.addEventListener('click', function () { fechar(true); });
      fundo.addEventListener('click', function (ev) { if (ev.target === fundo) fechar(false); });
      document.addEventListener('keydown', onKey);

      acoes.appendChild(btnCancelar);
      acoes.appendChild(btnOk);
      caixa.appendChild(texto);
      caixa.appendChild(acoes);
      fundo.appendChild(caixa);
      document.body.appendChild(fundo);
      btnCancelar.focus();
    });
  }

  // Tooltips acessíveis (.fg-info + role="tooltip"): hover/foco via CSS, toque no celular e fecha com Esc.
  function fecharTooltips() {
    document.querySelectorAll('.fg-info.is-open').forEach(function (btn) {
      btn.classList.remove('is-open');
    });
  }

  document.addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('.fg-info') : null;
    if (!btn) { fecharTooltips(); return; }
    var estavaAberta = btn.classList.contains('is-open');
    fecharTooltips();
    if (!estavaAberta) btn.classList.add('is-open');
  });

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') {
      fecharTooltips();
      if (document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('fg-info')) {
        document.activeElement.blur();
      }
    }
  });

  global.FGAcoes = { registrar: registrar, executar: executar, confirmar: confirmar };
})(window);
