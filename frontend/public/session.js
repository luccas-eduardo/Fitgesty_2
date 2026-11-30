/* ==========================================================================
   FitGesty — session.js (sessão isolada por aba + helpers de segurança)
   Carregar ANTES de auth-guard.js e dos scripts de cada página.

   - Credenciais e metadados da sessão ficam só em sessionStorage (cada aba tem a sua;
     fechar a aba encerra a sessão). Nada de token em localStorage.
   - Toda chamada à API leva Authorization: Bearer <token da aba> (FG.apiFetch).
     O cookie fit_session serve apenas ao portão das páginas HTML no servidor.
   - FG.logout() revoga o token no servidor (POST /api/logout) e limpa o navegador.
   - FG.escapeHtml: escape para innerHTML e atributos (ações usam data-acao + data-arg; ver fg-acoes.js).
   ========================================================================== */
(function (global) {
  'use strict';

  // Chaves que compõem a sessão. Versões antigas gravavam tudo isso em localStorage (compartilhado
  // entre abas e persistente): são apagadas de lá no login, no guard e no logout.
  var SESSION_KEYS = [
    'fit_token', 'fit_role', 'fit_is_demo', 'fit_academy_id', 'fit_academy_name',
    'fit_user_name', 'fit_user_id', 'fit_ultima_presenca_msg', 'fit_last_presenca'
  ];

  function safeStorage(kind) {
    try { return global[kind]; } catch (e) { return null; }
  }

  function purgeLegacy() {
    var ls = safeStorage('localStorage');
    if (!ls) return;
    SESSION_KEYS.forEach(function (k) { try { ls.removeItem(k); } catch (e) { /* storage bloqueado */ } });
  }

  var session = {
    get: function (key) {
      var ss = safeStorage('sessionStorage');
      try { return ss ? ss.getItem(key) : null; } catch (e) { return null; }
    },
    set: function (key, value) {
      var ss = safeStorage('sessionStorage');
      try { if (ss && value !== undefined && value !== null && value !== '') ss.setItem(key, String(value)); } catch (e) { /* cheio/bloqueado */ }
    },
    token: function () { return session.get('fit_token'); },
    role: function () { return session.get('fit_role'); },
    // Grava a resposta de /api/login (ou /api/biometric/login). Nunca persiste isDemo: modo demo não existe no cliente.
    save: function (data) {
      purgeLegacy();
      session.set('fit_token', data.token);
      session.set('fit_role', data.role);
      session.set('fit_academy_id', data.academyId);
      session.set('fit_academy_name', data.academyName);
      session.set('fit_user_name', data.name || data.userName);
      session.set('fit_user_id', data.memberId);
      if (data.presenca && data.presenca.mensagem) session.set('fit_ultima_presenca_msg', data.presenca.mensagem);
    },
    // Atualiza metadados com o que o servidor confirmou em /api/auth/me.
    saveProfile: function (user) {
      session.set('fit_role', user.role);
      session.set('fit_academy_id', user.academyId);
      session.set('fit_user_id', user.memberId || user.id);
      session.set('fit_academy_name', user.academyName);
      session.set('fit_user_name', user.name);
    },
    clear: function () {
      var ss = safeStorage('sessionStorage');
      SESSION_KEYS.forEach(function (k) { try { if (ss) ss.removeItem(k); } catch (e) { /* ignora */ } });
      purgeLegacy();
    },
    purgeLegacy: purgeLegacy
  };

  // fetch autenticado: injeta o Bearer da aba. Se o chamador passar headers próprios, eles são preservados.
  function apiFetch(url, options) {
    var opts = Object.assign({}, options || {});
    var headers = Object.assign({}, opts.headers || {});
    var token = session.token();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    opts.headers = headers;
    opts.cache = 'no-store';
    opts.credentials = 'same-origin';
    return fetch(url, opts);
  }

  // Logout real: revoga no servidor (com teto de 3 s para nunca prender o usuário) e limpa a aba.
  function logout(redirectTo) {
    var destino = redirectTo || '/login.html';
    var token = session.token();
    var finalizar = function () {
      session.clear();
      global.location.replace(destino);
    };
    if (!token) return finalizar();
    var chamada = fetch('/api/logout', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + token },
      credentials: 'same-origin',
      cache: 'no-store',
      keepalive: true
    }).catch(function () { /* offline: ainda assim limpa a aba */ });
    var teto = new Promise(function (resolve) { setTimeout(resolve, 3000); });
    return Promise.race([chamada, teto]).then(finalizar, finalizar);
  }

  function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
  }

  global.FG = {
    session: session,
    apiFetch: apiFetch,
    logout: logout,
    escapeHtml: escapeHtml
  };
})(window);
