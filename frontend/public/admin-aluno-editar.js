/*
  FitGesty — admin-aluno-editar.js (Onda 12 — Parte A: painel lateral acessível de edição do aluno)
  Carregado por admin.js após admin-alunos.js. Reutiliza .fg-drawer, .fg-acoes e reqAdmin/stateMembers/statePlanos.
*/
(function (global) {
  'use strict';

  var prevFocus = null;
  var alunoAtualId = null;
  var drawerCriado = false;

  var CAMPOS = [
    { id: 'edAlunoNome', err: 'err-edAlunoNome' },
    { id: 'edAlunoEmail', err: 'err-edAlunoEmail' },
    { id: 'edAlunoFone', err: 'err-edAlunoFone' },
    { id: 'edAlunoPlano', err: 'err-edAlunoPlano' },
    { id: 'edAlunoVenc', err: 'err-edAlunoVenc' },
    { id: 'edAlunoStatus', err: 'err-edAlunoStatus' },
    { id: 'edAlunoAcess', err: 'err-edAlunoAcess' },
    { id: 'edAlunoSenha', err: 'err-edAlunoSenha' }
  ];

  function criarEl(tag, cls, txt) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (txt !== undefined) el.textContent = txt;
    return el;
  }

  function limparErros() {
    CAMPOS.forEach(function (c) {
      var inp = document.getElementById(c.id);
      var err = document.getElementById(c.err);
      if (inp) inp.removeAttribute('aria-invalid');
      if (err) err.textContent = '';
    });
  }

  function definirErroCampo(inputId, msg) {
    var inp = document.getElementById(inputId);
    var err = document.getElementById('err-' + inputId);
    if (err) err.textContent = msg;
    if (inp) {
      inp.setAttribute('aria-invalid', 'true');
      inp.focus();
    }
  }

  function mapearCampoDoErro(msg) {
    var m = String(msg || '').toLowerCase();
    if (m.includes('e-mail') || m.includes('email')) return 'edAlunoEmail';
    if (m.includes('telefone') || m.includes('whatsapp')) return 'edAlunoFone';
    if (m.includes('plano')) return 'edAlunoPlano';
    if (m.includes('vencimento') || m.includes('data')) return 'edAlunoVenc';
    if (m.includes('situação') || m.includes('status')) return 'edAlunoStatus';
    if (m.includes('senha')) return 'edAlunoSenha';
    return 'edAlunoNome';
  }

  function adicionarCampo(form, { id, label, type, help, placeholder, maxLen, isSelect }) {
    var wrap = criarEl('div', 'fg-field');
    var lbl = criarEl('label', '', label);
    lbl.setAttribute('for', id);
    wrap.appendChild(lbl);

    var ctrl = isSelect ? criarEl('select', 'fg-select') : criarEl('input', 'fg-input');
    ctrl.id = id;
    if (!isSelect) {
      ctrl.type = type || 'text';
      if (placeholder) ctrl.placeholder = placeholder;
      if (maxLen) ctrl.maxLength = maxLen;
    }

    var described = ['err-' + id];
    if (help) described.unshift('help-' + id);
    ctrl.setAttribute('aria-describedby', described.join(' '));
    wrap.appendChild(ctrl);

    if (help) {
      var helpEl = criarEl('span', 'fg-field-help', help);
      helpEl.id = 'help-' + id;
      wrap.appendChild(helpEl);
    }

    var errEl = criarEl('span', 'fg-field-error');
    errEl.id = 'err-' + id;
    errEl.setAttribute('role', 'alert');
    errEl.setAttribute('aria-live', 'polite');
    wrap.appendChild(errEl);

    form.appendChild(wrap);
    return ctrl;
  }

  function garantirDrawer() {
    if (drawerCriado) return;
    drawerCriado = true;

    var backdrop = criarEl('div', 'fg-drawer-backdrop');
    backdrop.id = 'drawerEditarAlunoBackdrop';
    backdrop.hidden = true;

    var drawer = criarEl('aside', 'fg-drawer');
    drawer.id = 'drawerEditarAluno';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-modal', 'true');
    drawer.setAttribute('aria-labelledby', 'edAlunoTitulo');
    drawer.hidden = true;

    var head = criarEl('div', 'fg-drawer-head');
    var titleBox = criarEl('div');
    var titulo = criarEl('h3', 'fg-card-title', 'Editar aluno');
    titulo.id = 'edAlunoTitulo';
    var sub = criarEl('p', 'fg-card-sub', 'Atualize os dados cadastrais, plano e acesso do aluno.');
    titleBox.appendChild(titulo);
    titleBox.appendChild(sub);

    var btnX = criarEl('button', 'fg-btn fg-btn-outline', '✕');
    btnX.type = 'button';
    btnX.id = 'btnFecharEditarAluno';
    btnX.setAttribute('aria-label', 'Fechar edição do aluno');
    head.appendChild(titleBox);
    head.appendChild(btnX);
    drawer.appendChild(head);

    var form = criarEl('form', 'fg-ed-form');
    form.id = 'formEditarAluno';
    form.noValidate = true;

    adicionarCampo(form, { id: 'edAlunoNome', label: 'Nome completo', maxLen: 120 });
    adicionarCampo(form, {
      id: 'edAlunoEmail',
      label: 'E-mail de acesso',
      type: 'email',
      maxLen: 160,
      help: 'Alterar o e-mail muda o login do aluno.'
    });
    adicionarCampo(form, { id: 'edAlunoFone', label: 'Telefone / WhatsApp', type: 'tel', maxLen: 30, placeholder: '(00) 90000-0000' });
    adicionarCampo(form, { id: 'edAlunoPlano', label: 'Plano', isSelect: true });
    adicionarCampo(form, { id: 'edAlunoVenc', label: 'Vencimento (opcional)', type: 'date' });
    var selStatus = adicionarCampo(form, { id: 'edAlunoStatus', label: 'Situação', isSelect: true });
    ['Ativo', 'Pendente', 'Inativo'].forEach(function (st) {
      var o = criarEl('option', '', st);
      o.value = st;
      selStatus.appendChild(o);
    });
    adicionarCampo(form, { id: 'edAlunoAcess', label: 'Necessidades de acessibilidade', maxLen: 200 });
    adicionarCampo(form, {
      id: 'edAlunoSenha',
      label: 'Nova senha (opcional)',
      type: 'password',
      help: 'Deixe em branco para manter. Mínimo de 6 caracteres.'
    });

    var acoes = criarEl('div', 'fg-acoes');
    var btnSalvar = criarEl('button', 'fg-btn fg-btn-primary', 'Salvar');
    btnSalvar.type = 'submit';
    btnSalvar.id = 'btnSalvarEdicaoAluno';
    var btnCancelar = criarEl('button', 'fg-btn fg-btn-outline', 'Cancelar');
    btnCancelar.type = 'button';
    btnCancelar.id = 'btnCancelarEdicaoAluno';
    acoes.appendChild(btnSalvar);
    acoes.appendChild(btnCancelar);
    form.appendChild(acoes);

    drawer.appendChild(form);
    document.body.appendChild(backdrop);
    document.body.appendChild(drawer);

    btnX.addEventListener('click', fecharDrawer);
    btnCancelar.addEventListener('click', fecharDrawer);
    backdrop.addEventListener('click', fecharDrawer);

    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      if (!alunoAtualId) return;
      limparErros();

      var nome = document.getElementById('edAlunoNome').value.trim();
      var email = document.getElementById('edAlunoEmail').value.trim();
      var phone = document.getElementById('edAlunoFone').value.trim();
      var plan = document.getElementById('edAlunoPlano').value;
      var planEndDate = document.getElementById('edAlunoVenc').value || null;
      var status = document.getElementById('edAlunoStatus').value;
      var accessibilityNeeds = document.getElementById('edAlunoAcess').value.trim();
      var password = document.getElementById('edAlunoSenha').value;

      if (nome.length < 2) {
        definirErroCampo('edAlunoNome', 'Informe o nome completo (mínimo 2 caracteres).');
        return;
      }
      if (!email || !/^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@]{2,}$/.test(email)) {
        definirErroCampo('edAlunoEmail', 'Informe um e-mail válido.');
        return;
      }
      var digits = phone.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 11) {
        definirErroCampo('edAlunoFone', 'Informe um telefone/WhatsApp válido com DDD (10 ou 11 dígitos).');
        return;
      }
      if (password && password.trim().length < 6) {
        definirErroCampo('edAlunoSenha', 'A nova senha deve ter no mínimo 6 caracteres.');
        return;
      }

      btnSalvar.disabled = true;
      btnSalvar.textContent = 'Salvando...';
      try {
        var body = { name: nome, email: email, phone: phone, plan: plan, planEndDate: planEndDate, status: status, accessibilityNeeds: accessibilityNeeds };
        if (password && password.trim()) body.password = password.trim();
        await global.reqAdmin('/api/members/' + encodeURIComponent(alunoAtualId), 'PUT', body);
        if (typeof global.showToast === 'function') global.showToast('Aluno atualizado com sucesso.');
        fecharDrawer();
        if (typeof global.carregarTudo === 'function') await global.carregarTudo();
      } catch (err) {
        var campo = mapearCampoDoErro(err.message);
        definirErroCampo(campo, err.message || 'Erro ao salvar alterações.');
        if (typeof global.showToast === 'function') global.showToast(err.message || 'Erro ao atualizar aluno.', 'error');
      } finally {
        btnSalvar.disabled = false;
        btnSalvar.textContent = 'Salvar';
      }
    });

    document.addEventListener('keydown', function (ev) {
      if (drawer.hidden) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        fecharDrawer();
        return;
      }
      if (ev.key === 'Tab') {
        var foco = drawer.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])');
        if (!foco.length) return;
        var prim = foco[0];
        var ult = foco[foco.length - 1];
        if (ev.shiftKey && document.activeElement === prim) { ev.preventDefault(); ult.focus(); }
        else if (!ev.shiftKey && document.activeElement === ult) { ev.preventDefault(); prim.focus(); }
      }
    });
  }

  function fecharDrawer() {
    var drawer = document.getElementById('drawerEditarAluno');
    var backdrop = document.getElementById('drawerEditarAlunoBackdrop');
    if (drawer) drawer.hidden = true;
    if (backdrop) backdrop.hidden = true;
    alunoAtualId = null;
    if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
    prevFocus = null;
  }

  function abrirEditarAluno(id, triggerEl) {
    var lista = typeof stateMembers !== 'undefined' ? stateMembers : [];
    var aluno = lista.find(function (m) { return String(m.id) === String(id); });
    if (!aluno) return;

    garantirDrawer();
    limparErros();
    alunoAtualId = aluno.id;
    prevFocus = triggerEl || document.activeElement;

    var planos = typeof statePlanos !== 'undefined' ? statePlanos : [];
    var selPlano = document.getElementById('edAlunoPlano');
    if (selPlano) {
      selPlano.textContent = '';
      planos.forEach(function (p) {
        var o = criarEl('option', '', p.nome + ' — ' + Number(p.preco || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
        o.value = p.nome;
        if (p.nome === aluno.plan) o.selected = true;
        selPlano.appendChild(o);
      });
    }

    document.getElementById('edAlunoNome').value = aluno.name || '';
    document.getElementById('edAlunoEmail').value = aluno.email || '';
    document.getElementById('edAlunoFone').value = aluno.phone || '';
    document.getElementById('edAlunoVenc').value = aluno.planEndDate ? String(aluno.planEndDate).slice(0, 10) : '';
    document.getElementById('edAlunoStatus').value = aluno.status || 'Ativo';
    document.getElementById('edAlunoAcess').value = aluno.accessibilityNeeds || '';
    document.getElementById('edAlunoSenha').value = '';

    document.getElementById('drawerEditarAlunoBackdrop').hidden = false;
    var drawer = document.getElementById('drawerEditarAluno');
    drawer.hidden = false;
    var focoInicial = document.getElementById('edAlunoNome');
    if (focoInicial) focoInicial.focus();
  }

  (typeof FGAcoes !== 'undefined') && FGAcoes.registrar({ abrirEditarAluno: (el) => abrirEditarAluno(el.dataset.arg, el) });
  global.FGAdminEditarAluno = { abrir: abrirEditarAluno, fechar: fecharDrawer };
})(window);
