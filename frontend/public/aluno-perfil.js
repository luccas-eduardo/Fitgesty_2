/*
  FitGesty — aluno-perfil.js (Onda 10: B4 Meu plano + Meus dados do aluno).
  Carregar após aluno.js.
*/
(function (global) {
  'use strict';

  function formatarBRL(valor) {
    return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function formatarDataBr(iso) {
    if (!iso) return '—';
    var partes = String(iso).slice(0, 10).split('-');
    return partes.length === 3 ? partes[2] + '/' + partes[1] + '/' + partes[0] : iso;
  }

  function setTxt(id, valor) {
    var el = document.getElementById(id);
    if (el) el.textContent = valor;
  }

  // "Nenhuma informada" é o valor padrão do servidor, não um texto do aluno.
  function textoAcessibilidade(v) {
    var t = String(v == null ? '' : v).trim();
    return t.toLowerCase() === 'nenhuma informada' ? '' : t;
  }

  function aplicarPerfilNaTela(perfil) {
    if (!perfil) return;
    setTxt('perfilPlanoNome', perfil.plan || 'Mensal');
    setTxt('perfilPlanoMensalidade', formatarBRL(perfil.mensalidade) + '/mês');
    setTxt('perfilPlanoVencimento', formatarDataBr(perfil.vencimento));

    var sitEl = document.getElementById('perfilPlanoSituacao');
    if (sitEl) {
      var st = perfil.status || 'Ativo';
      sitEl.textContent = st;
      sitEl.className = 'fg-badge ' + (st === 'Ativo' ? 'green' : (st === 'Pendente' ? 'yellow' : 'red'));
    }

    var dias = Number(perfil.diasRestantes || 0);
    var diasTexto = dias < 0
      ? 'Vencido há ' + Math.abs(dias) + ' dia(s)'
      : (dias === 0 ? 'Vence hoje' : 'Faltam ' + dias + ' dia(s)');
    setTxt('perfilPlanoDias', diasTexto);
    setTxt('alunoHeaderPlan', 'Plano ' + (perfil.plan || 'Ativo'));

    var nomeInp = document.getElementById('perfilNome');
    var emailInp = document.getElementById('perfilEmail');
    var phoneInp = document.getElementById('perfilPhone');
    var accessInp = document.getElementById('perfilAccess');
    if (nomeInp) nomeInp.value = perfil.name || '';
    if (emailInp) emailInp.value = perfil.email || '';
    if (phoneInp) phoneInp.value = perfil.phone || '';
    if (accessInp) accessInp.value = textoAcessibilidade(perfil.accessibilityNeeds);
    var consentInp = document.getElementById('perfilAccessConsent');
    if (consentInp) consentInp.checked = false; // o consentimento é dado a cada gravação
  }

  async function carregarPerfil() {
    try {
      var perfil = await global.reqAluno('/api/aluno/perfil');
      aplicarPerfilNaTela(perfil);
      return perfil;
    } catch (_) {
      return null;
    }
  }

  function bindPerfil() {
    var form = document.getElementById('formPerfilAluno');
    if (!form) return;
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var btn = document.getElementById('btnSalvarPerfilAluno');
      var name = (document.getElementById('perfilNome')?.value || '').trim();
      var phone = (document.getElementById('perfilPhone')?.value || '').trim();
      var accessibilityNeeds = textoAcessibilidade(document.getElementById('perfilAccess')?.value);
      var consentInp = document.getElementById('perfilAccessConsent');
      var accessibilityConsent = Boolean(consentInp && consentInp.checked);
      if (accessibilityNeeds && !accessibilityConsent) {
        global.showToast('Marque a autorização para registrar a acessibilidade, ou deixe o campo em branco.', 'error');
        if (consentInp) consentInp.focus();
        return;
      }
      if (btn) btn.disabled = true;
      try {
        var atualizado = await global.reqAluno('/api/aluno/perfil', 'PUT', {
          name: name,
          phone: phone,
          accessibilityNeeds: accessibilityNeeds,
          accessibilityConsent: accessibilityConsent
        });
        if (global.FG && global.FG.session) {
          global.FG.session.set('fit_user_name', atualizado.name);
        }
        var primeiro = String(atualizado.name || 'Aluno').split(' ')[0];
        setTxt('alunoHeaderName', atualizado.name);
        setTxt('alunoAvatarInitial', primeiro.charAt(0).toUpperCase());
        setTxt('alunoWelcomeTitle', 'Olá, ' + primeiro + '!');
        aplicarPerfilNaTela(atualizado);
        global.showToast('Seus dados foram atualizados.');
      } catch (err) {
        global.showToast((err && err.message) || 'Não foi possível salvar seus dados.', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindPerfil);
  } else {
    bindPerfil();
  }

  global.FGAlunoPerfil = {
    carregar: carregarPerfil,
    aplicar: aplicarPerfilNaTela
  };
})(window);
