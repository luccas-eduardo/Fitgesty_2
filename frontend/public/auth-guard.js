/* ==========================================================================
   FitGesty — auth-guard.js (portão de páginas protegidas, lado do cliente)
   Pré-requisito: session.js carregado antes. A página só é revelada depois que
   /api/auth/me aceitar o Bearer DESTA aba e o perfil bater com a página.
   Cookie presente + sessionStorage vazio (ex.: URL colada em aba nova) => /login.html.
   Defesa em profundidade: a API revalida o token em cada chamada.
   ========================================================================== */
(function () {
  'use strict';

  var root = document.documentElement;
  // Falha fechada: oculta já (o <style id="fg-guard-style"> no <head> faz o mesmo antes deste script rodar).
  root.style.visibility = 'hidden';

  if (window.location.search) {
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  var FG = window.FG;
  var regrasPorPagina = [
    { match: ['/superadmin.html', '/superadmin'], roles: ['superadmin'] },
    { match: ['/admin.html', '/admin'], roles: ['admin'] },
    { match: ['/funcionario.html', '/funcionario'], roles: ['admin', 'funcionario', 'professor'] },
    { match: ['/aluno.html', '/aluno'], roles: ['aluno'] }
  ];

  var cleanPath = window.location.pathname.toLowerCase().replace(/\/+$/, '');
  var regra = regrasPorPagina.find(function (r) {
    return r.match.some(function (m) { return cleanPath.endsWith(m); });
  });

  function irParaLogin() {
    if (FG) FG.session.clear();
    window.location.replace('/login.html');
  }

  function revelar() {
    root.style.visibility = 'visible';
  }

  var validando = 0; // descarta respostas de validações antigas (pageshow + carga inicial)

  function validar() {
    if (!FG || !regra) return irParaLogin();
    FG.session.purgeLegacy();

    var token = FG.session.token();
    var role = FG.session.role();
    if (!token || !role || regra.roles.indexOf(role) === -1) return irParaLogin();

    root.style.visibility = 'hidden';
    var minhaValidacao = ++validando;

    fetch('/api/auth/me', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Authorization': 'Bearer ' + token }
    })
      .then(function (res) {
        if (!res.ok) throw new Error('Sessão inválida');
        return res.json();
      })
      .then(function (user) {
        if (minhaValidacao !== validando) return;
        // Sessão de demonstração não é aceita no cliente; o perfil confirmado pelo servidor precisa bater com a página.
        if (!user || user.isDemo || regra.roles.indexOf(user.role) === -1) throw new Error('Perfil não autorizado');
        FG.session.saveProfile(user);
        revelar();
      })
      .catch(function () {
        if (minhaValidacao !== validando) return;
        irParaLogin();
      });
  }

  validar();

  // Voltar/avançar do navegador pode restaurar a página do bfcache já revelada, mesmo após logout:
  // oculta e revalida no servidor antes de mostrar de novo.
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) validar();
  });
})();
