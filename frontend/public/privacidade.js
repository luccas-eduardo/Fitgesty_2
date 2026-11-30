/* Página de privacidade (LGPD): envia o pedido e mostra para quem ele foi enviado. */
(function () {
  'use strict';

  var MSG_GENERICA = 'Sua solicitação foi registrada e será respondida pela equipe de privacidade da plataforma.';

  function init() {
    var form = document.getElementById('formPrivacidade');
    if (!form) return;
    var erro = document.getElementById('privErro');
    var resultado = document.getElementById('privResultado');
    var botao = document.getElementById('privEnviar');

    function mostrarResultado(contato) {
      resultado.textContent = '';
      var titulo = document.createElement('p');
      titulo.textContent = 'Pedido registrado com sucesso.';
      var destino = document.createElement('p');
      destino.className = 'lp-privacidade-destino';
      destino.textContent = contato ? 'Solicitação enviada para: ' + contato : MSG_GENERICA;
      resultado.appendChild(titulo);
      resultado.appendChild(destino);
      resultado.hidden = false;
      resultado.focus();
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var dados = new FormData(form);
      var corpo = {
        nome: dados.get('nome') || '',
        contato: dados.get('contato') || '',
        tipo: dados.get('tipo') || '',
        observacao: dados.get('observacao') || ''
      };
      erro.textContent = '';
      resultado.hidden = true;
      botao.disabled = true;
      botao.textContent = 'Enviando...';
      fetch('/api/privacidade/pedidos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo)
      })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (data) {
            return { ok: res.ok, status: res.status, data: data };
          });
        })
        .then(function (r) {
          if (r.ok) {
            form.reset();
            mostrarResultado(typeof r.data.contato === 'string' ? r.data.contato : '');
          } else if (r.status === 429) {
            erro.textContent = r.data.error || 'Muitos pedidos em sequência. Tente novamente mais tarde.';
          } else {
            erro.textContent = r.data.error || 'Não foi possível enviar agora. Tente novamente.';
          }
        })
        .catch(function () {
          erro.textContent = 'Sem conexão. Tente novamente.';
        })
        .then(function () {
          botao.disabled = false;
          botao.textContent = 'Enviar pedido';
        });
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
