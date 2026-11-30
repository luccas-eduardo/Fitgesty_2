/**
 * FitGesty — Roteiro público de captação de alunos para academias Pro (Onda 3C)
 * Carregado antes de lead-bot.js. Nunca inicia contato automático; apenas consulta
 * academias parceiras (/api/captacao/academias) e grava o lead (/api/captacao/aluno).
 */
(function () {
  'use strict';

  var PERIODOS = ['Manhã', 'Tarde', 'Noite'];
  var LGPD_ALUNO = 'Seus dados serão enviados à academia escolhida e à equipe da plataforma FitGesty, que opera o serviço e pode consultá-los e excluí-los. Você pode pedir a exclusão a qualquer momento. Se você não se matricular, guardamos por até 12 meses.';
  var ALUNO_STEP_META = [
    ['nome', 'Nome completo'], ['whatsapp', 'WhatsApp'], ['email', 'E-mail'],
    ['cidade', 'Cidade'], ['academia', 'Academia'], ['modalidades', 'Modalidades'],
    ['periodo_contato', 'Período'], ['observacao', 'Observação'], ['consentimento_lgpd', 'LGPD']
  ];

  function createStudentFlow(bot, helpers) {
    var el = helpers.el;
    var svgIcon = helpers.svgIcon;
    var maskPhone = helpers.maskPhone;
    var EMAIL_RE = helpers.EMAIL_RE;
    var MODALIDADES = helpers.MODALIDADES;

    var state = {
      answers: { modalidades: [], consentimento_lgpd: false },
      academias: [],
      step: 0,
      returnToSummary: false,
      ended: false
    };

    function reset() {
      state.answers = { modalidades: [], consentimento_lgpd: false };
      state.academias = [];
      state.step = 0;
      state.returnToSummary = false;
      state.ended = false;
    }

    function backBtn(target) {
      var b = el('button', 'chat-back-btn', '← Voltar e corrigir anterior');
      b.type = 'button';
      b.setAttribute('aria-label', 'Voltar para corrigir a resposta anterior');
      b.addEventListener('click', function () {
        state.returnToSummary = false;
        state.step = typeof target === 'number' ? target : Math.max(0, state.step - 1);
        askStep();
      });
      return b;
    }

    function advance(idx) {
      if (state.returnToSummary && idx !== 3) {
        state.returnToSummary = false;
        state.step = 9;
      } else {
        state.step = idx + 1;
      }
      askStep();
    }

    function renderText(opts) {
      var form = el('form', 'chat-input-form');
      var group = el('div', 'chat-field-group');
      var id = 'fg-aluno-input-' + state.step;
      var label = el('label', 'chat-field-label', opts.label);
      label.setAttribute('for', id);

      var row = el('div', 'chat-input-row');
      var input = el('input', 'chat-text-input');
      input.id = id;
      input.type = opts.type || 'text';
      input.placeholder = opts.placeholder || '';
      input.value = opts.value || '';
      input.required = !opts.optional;
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('maxlength', String(opts.maxLen || 120));
      if (opts.maskFn) input.addEventListener('input', function () { input.value = opts.maskFn(input.value); });

      var submit = el('button', 'chat-send-btn', opts.submitLabel || 'Continuar');
      submit.type = 'submit';
      row.appendChild(input);
      row.appendChild(submit);
      group.appendChild(label);
      group.appendChild(row);
      form.appendChild(group);

      if (opts.showBack || opts.onSkip) {
        var actions = el('div', 'chat-actions-bar');
        if (opts.showBack) actions.appendChild(backBtn());
        if (opts.onSkip) {
          var skip = el('button', 'chat-secondary-btn', 'Pular');
          skip.type = 'button';
          skip.addEventListener('click', opts.onSkip);
          var right = el('div', 'chat-actions-right');
          right.appendChild(skip);
          actions.appendChild(right);
        }
        form.appendChild(actions);
      }

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        opts.onSubmit(input.value, submit);
      });
      bot.inputAreaEl.appendChild(form);
    }

    function renderQuick(options, stepIdx, onPick) {
      var wrap = el('div', 'chat-quick-replies');
      options.forEach(function (opt) {
        var b = el('button', 'chat-quick-btn', opt.label || opt);
        b.type = 'button';
        b.addEventListener('click', function () { onPick(opt); });
        wrap.appendChild(b);
      });
      bot.inputAreaEl.appendChild(wrap);
      if (stepIdx > 0) {
        var actions = el('div', 'chat-actions-bar');
        actions.appendChild(backBtn());
        bot.inputAreaEl.appendChild(actions);
      }
    }

    function renderModalidades() {
      var selected = new Set(Array.isArray(state.answers.modalidades) ? state.answers.modalidades : []);
      var grid = el('div', 'chat-chips-grid');
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-label', 'Modalidades de interesse');

      var sync = function (btn, mod) {
        var on = selected.has(mod);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.innerHTML = '';
        if (on) {
          var chk = el('span', 'chat-chip-check');
          chk.appendChild(svgIcon(['M20 6L9 17l-5-5']));
          btn.appendChild(chk);
        }
        btn.appendChild(el('span', '', mod));
      };

      MODALIDADES.forEach(function (mod) {
        var b = el('button', 'chat-chip-btn');
        b.type = 'button';
        sync(b, mod);
        b.addEventListener('click', function () {
          if (selected.has(mod)) selected.delete(mod); else selected.add(mod);
          sync(b, mod);
        });
        grid.appendChild(b);
      });

      var actions = el('div', 'chat-actions-bar');
      actions.appendChild(backBtn());
      var right = el('div', 'chat-actions-right');
      var nextBtn = el('button', 'chat-primary-btn', 'Continuar');
      nextBtn.type = 'button';
      nextBtn.addEventListener('click', function () {
        if (selected.size < 1) return bot.showError('Selecione pelo menos 1 modalidade para continuar.');
        state.answers.modalidades = Array.from(selected);
        bot.addMsg('chat-bubble-user', state.answers.modalidades.join(', '));
        advance(5);
      });
      right.appendChild(nextBtn);
      actions.appendChild(right);
      bot.inputAreaEl.appendChild(grid);
      bot.inputAreaEl.appendChild(actions);
    }

    function renderObservacao() {
      var form = el('form', 'chat-optionals-form');
      var grp = el('div', 'chat-field-group');
      var lbl = el('label', 'chat-field-label', 'Observação (opcional)');
      lbl.setAttribute('for', 'fg-aluno-obs');
      var area = el('textarea', 'chat-textarea');
      area.id = 'fg-aluno-obs';
      area.placeholder = 'Horário desejado, objetivos ou dúvidas para a academia...';
      area.value = state.answers.observacao || '';
      area.setAttribute('maxlength', '500');
      grp.appendChild(lbl);
      grp.appendChild(area);
      form.appendChild(grp);

      var actions = el('div', 'chat-actions-bar');
      actions.appendChild(backBtn());
      var right = el('div', 'chat-actions-right');
      var skipBtn = el('button', 'chat-secondary-btn', 'Pular');
      skipBtn.type = 'button';
      skipBtn.addEventListener('click', function () {
        state.answers.observacao = '';
        bot.addMsg('chat-bubble-user', 'Pular observação');
        advance(7);
      });
      var nextBtn = el('button', 'chat-primary-btn', 'Continuar');
      nextBtn.type = 'submit';
      right.appendChild(skipBtn);
      right.appendChild(nextBtn);
      actions.appendChild(right);
      form.appendChild(actions);

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var obs = area.value.trim();
        if (obs.length > 500) return bot.showError('Observação deve ter no máximo 500 caracteres.');
        state.answers.observacao = obs;
        bot.addMsg('chat-bubble-user', obs || 'Sem observações');
        advance(7);
      });
      bot.inputAreaEl.appendChild(form);
    }

    function renderLgpd() {
      var form = el('form', 'chat-lgpd-form');
      var lbl = el('label', 'chat-lgpd-box');
      lbl.setAttribute('for', 'fg-lgpd-aluno-consent');
      var chk = el('input', 'chat-lgpd-checkbox');
      chk.type = 'checkbox';
      chk.id = 'fg-lgpd-aluno-consent';
      chk.checked = Boolean(state.answers.consentimento_lgpd);
      chk.addEventListener('change', function () { state.answers.consentimento_lgpd = Boolean(chk.checked); });
      lbl.appendChild(chk);
      lbl.appendChild(el('span', 'chat-lgpd-text', LGPD_ALUNO));
      form.appendChild(lbl);

      var actions = el('div', 'chat-actions-bar');
      actions.appendChild(backBtn());
      var right = el('div', 'chat-actions-right');
      var nextBtn = el('button', 'chat-primary-btn', 'Revisar respostas');
      nextBtn.type = 'button';
      nextBtn.addEventListener('click', function () {
        if (!chk.checked) return bot.showError('Marque a caixa de consentimento para prosseguir.');
        state.answers.consentimento_lgpd = true;
        bot.addMsg('chat-bubble-user', 'Concordo com o envio para a academia escolhida');
        advance(8);
      });
      right.appendChild(nextBtn);
      actions.appendChild(right);
      form.appendChild(actions);
      bot.inputAreaEl.appendChild(form);
    }

    function renderSummary() {
      var card = el('div', 'chat-summary-card');
      card.appendChild(el('h4', 'chat-summary-title', 'Resumo do seu pedido'));
      var list = el('ul', 'chat-summary-list');
      [
        ['Nome', state.answers.nome],
        ['WhatsApp', state.answers.whatsapp],
        ['E-mail', state.answers.email || 'Não informado'],
        ['Cidade', state.answers.cidade_informada],
        ['Academia', state.answers.academia_label],
        ['Modalidades', (state.answers.modalidades || []).join(', ')],
        ['Período', state.answers.periodo_contato],
        ['Observação', state.answers.observacao || 'Nenhuma'],
        ['Consentimento LGPD', state.answers.consentimento_lgpd ? 'Confirmado' : 'Pendente']
      ].forEach(function (pair) {
        var li = el('li', 'chat-summary-item');
        li.appendChild(el('span', 'chat-summary-key', pair[0]));
        li.appendChild(el('span', 'chat-summary-val', pair[1] || '—'));
        list.appendChild(li);
      });
      card.appendChild(list);

      var editPicker = el('div', 'chat-edit-picker');
      editPicker.hidden = true;
      ALUNO_STEP_META.forEach(function (m, idx) {
        var b = el('button', 'chat-secondary-btn', m[1]);
        b.type = 'button';
        b.addEventListener('click', function () {
          state.returnToSummary = true;
          state.step = idx;
          askStep();
        });
        editPicker.appendChild(b);
      });
      card.appendChild(editPicker);

      var actions = el('div', 'chat-actions-bar');
      actions.appendChild(backBtn(8));
      var right = el('div', 'chat-actions-right');
      var fixBtn = el('button', 'chat-secondary-btn', 'Corrigir');
      fixBtn.type = 'button';
      fixBtn.setAttribute('aria-expanded', 'false');
      fixBtn.addEventListener('click', function () {
        var open = editPicker.hidden;
        editPicker.hidden = !open;
        fixBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      var sendBtn = el('button', 'chat-primary-btn', 'Enviar');
      sendBtn.type = 'button';
      sendBtn.addEventListener('click', function () { submitStudent(sendBtn); });
      right.appendChild(fixBtn);
      right.appendChild(sendBtn);
      actions.appendChild(right);
      bot.inputAreaEl.appendChild(card);
      bot.inputAreaEl.appendChild(actions);
    }

    async function searchCity(cidadeRaw, btn) {
      var cidade = cidadeRaw.trim();
      if (cidade.length < 2 || cidade.length > 80) {
        return bot.showError('Informe o nome da cidade (entre 2 e 80 caracteres).');
      }
      if (btn) { btn.disabled = true; btn.textContent = 'Buscando...'; }
      try {
        var res = await fetch('/api/captacao/academias?cidade=' + encodeURIComponent(cidade));
        var data = await res.json().catch(function () { return null; });
        if (!res.ok || !Array.isArray(data)) {
          throw new Error((data && data.error) || 'Não foi possível buscar academias agora.');
        }
        bot.addMsg('chat-bubble-user', cidade);
        state.answers.cidade_informada = cidade;
        state.academias = data;
        if (data.length === 0) {
          bot.addMsg('chat-bubble-host', 'Ainda não há academias parceiras do FitGesty em ' + cidade + '.');
          bot.inputAreaEl.innerHTML = '';
          var wrap = el('div', 'chat-quick-replies');
          var retry = el('button', 'chat-quick-btn', 'Tentar outra cidade');
          retry.type = 'button';
          retry.addEventListener('click', function () { state.step = 3; askStep(); });
          var stop = el('button', 'chat-quick-btn', 'Encerrar');
          stop.type = 'button';
          stop.addEventListener('click', function () {
            state.ended = true;
            state.answers.nome = '';
            state.step = 0;
            bot.contexto = null;
            if (typeof bot.setSubtitle === 'function') bot.setSubtitle('Assistente automático');
            bot.addMsg('chat-bubble-user', 'Encerrar');
            bot.addMsg('chat-bubble-host', 'Atendimento encerrado. Nenhuma informação foi enviada.');
            bot.inputAreaEl.innerHTML = '';
            bot.inputAreaEl.hidden = true;
          });
          wrap.appendChild(retry);
          wrap.appendChild(stop);
          bot.inputAreaEl.appendChild(wrap);
          bot.focusCurrentControl();
          return;
        }
        advance(3);
      } catch (err) {
        if (btn) { btn.disabled = false; btn.textContent = 'Continuar'; }
        bot.showError(err.message || 'Falha momentânea ao buscar academias.');
      }
    }

    async function submitStudent(sendBtn) {
      if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = 'Enviando...'; }
      try {
        var res = await fetch('/api/captacao/aluno', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nome: state.answers.nome,
            whatsapp: state.answers.whatsapp,
            email: state.answers.email || null,
            cidade_informada: state.answers.cidade_informada,
            academia_id: state.answers.academia_id,
            modalidades: Array.isArray(state.answers.modalidades) ? state.answers.modalidades.slice() : [],
            periodo_contato: state.answers.periodo_contato,
            observacao: state.answers.observacao || null,
            consentimento_lgpd: state.answers.consentimento_lgpd === true
          })
        });
        var data = await res.json().catch(function () { return {}; });
        if (!res.ok) throw new Error(data.error || 'Não foi possível concluir o envio.');
        bot.submitted = true;
        bot.inputAreaEl.innerHTML = '';
        bot.inputAreaEl.hidden = true;
        if (bot.progressFillEl) bot.progressFillEl.style.width = '100%';
        var acadNome = state.answers.academia_nome || 'academia escolhida';
        var ctaBox = el('div', 'chat-completion-cta');
        var badge = el('p', 'chat-success-badge');
        badge.appendChild(svgIcon(['M20 6L9 17l-5-5'], 'chat-feedback-icon'));
        badge.appendChild(el('span', '', 'Pronto! Seus dados ficaram registrados no funil da ' + acadNome + '.'));
        ctaBox.appendChild(badge);
        bot.messagesEl.appendChild(ctaBox);
        bot.scrollToBottom();
      } catch (err) {
        if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = 'Enviar'; }
        bot.showError(err.message || 'Falha momentânea ao enviar. Tente novamente.');
      }
    }

    async function askStep() {
      var seq = ++bot.renderSeq;
      bot.inputAreaEl.innerHTML = '';
      var num = Math.min(10, state.step + 1);
      if (bot.progressFillEl) bot.progressFillEl.style.width = Math.round((num / 10) * 100) + '%';
      if (bot.stepCounterEl) bot.stepCounterEl.textContent = num + ' / 10';
      if (!(await bot.simulateTyping(seq))) return;

      var s = state.step;
      if (s === 0) {
        bot.addMsg('chat-bubble-host', 'Ótimo! Vou te conectar com uma academia parceira na sua cidade. Qual é o seu nome completo?');
        renderText({
          label: 'Nome completo (nome e sobrenome)', placeholder: 'Ex.: Mariana Oliveira', value: state.answers.nome, maxLen: 120,
          onSubmit: function (val) {
            if (val.trim().split(/\s+/).filter(Boolean).length < 2 || val.trim().length > 120) {
              return bot.showError('Informe seu nome completo (nome e sobrenome, até 120 caracteres).');
            }
            state.answers.nome = val.trim();
            bot.addMsg('chat-bubble-user', state.answers.nome);
            advance(0);
          }
        });
      } else if (s === 1) {
        bot.addMsg('chat-bubble-host', 'Qual é o seu WhatsApp com DDD?');
        renderText({
          label: 'WhatsApp com DDD', placeholder: '(00) 00000-0000', type: 'tel', showBack: true, maskFn: maskPhone,
          value: state.answers.whatsapp ? maskPhone(state.answers.whatsapp) : '', maxLen: 20,
          onSubmit: function (val) {
            var d = val.replace(/\D/g, '');
            if (d.length < 10 || d.length > 11) return bot.showError('Informe um WhatsApp válido com DDD (10 ou 11 dígitos).');
            state.answers.whatsapp = maskPhone(d);
            bot.addMsg('chat-bubble-user', state.answers.whatsapp);
            advance(1);
          }
        });
      } else if (s === 2) {
        bot.addMsg('chat-bubble-host', 'Quer informar um e-mail para contato? (Opcional — pode pular se preferir.)');
        renderText({
          label: 'E-mail (opcional)', placeholder: 'contato@exemplo.com', type: 'email', optional: true, showBack: true,
          value: state.answers.email, maxLen: 160,
          onSkip: function () {
            state.answers.email = '';
            bot.addMsg('chat-bubble-user', 'Pular e-mail');
            advance(2);
          },
          onSubmit: function (val) {
            var clean = val.trim().toLowerCase();
            if (!clean) {
              state.answers.email = '';
              bot.addMsg('chat-bubble-user', 'Pular e-mail');
              return advance(2);
            }
            if (clean.length > 160 || !EMAIL_RE.test(clean)) return bot.showError('Informe um endereço de e-mail válido.');
            state.answers.email = clean;
            bot.addMsg('chat-bubble-user', clean);
            advance(2);
          }
        });
      } else if (s === 3) {
        bot.addMsg('chat-bubble-host', 'Em qual cidade você procura academia?');
        renderText({
          label: 'Cidade', placeholder: 'Ex.: Campo Grande', showBack: true,
          value: state.answers.cidade_informada, maxLen: 80,
          onSubmit: function (val, btn) { searchCity(val, btn); }
        });
      } else if (s === 4) {
        if (!state.academias.length) { state.step = 3; return askStep(); }
        bot.addMsg('chat-bubble-host', 'Encontramos estas academias parceiras. Qual você prefere?');
        var opts = state.academias.map(function (a) {
          return { id: a.id, nome: a.nome, label: a.nome + ' — ' + a.cidade + (a.uf ? '/' + a.uf : '') };
        });
        renderQuick(opts, 4, function (picked) {
          state.answers.academia_id = picked.id;
          state.answers.academia_nome = picked.nome;
          state.answers.academia_label = picked.label;
          bot.addMsg('chat-bubble-user', picked.label);
          advance(4);
        });
      } else if (s === 5) {
        bot.addMsg('chat-bubble-host', 'Quais modalidades você tem interesse em praticar?');
        renderModalidades();
      } else if (s === 6) {
        bot.addMsg('chat-bubble-host', 'Qual é o melhor período para a academia falar com você?');
        renderQuick(PERIODOS, 6, function (val) {
          state.answers.periodo_contato = val;
          bot.addMsg('chat-bubble-user', val);
          advance(6);
        });
      } else if (s === 7) {
        bot.addMsg('chat-bubble-host', 'Quer deixar alguma observação para a academia? (Opcional — pode pular se preferir.)');
        renderObservacao();
      } else if (s === 8) {
        bot.addMsg('chat-bubble-host', 'Para concluir, confirme seu consentimento de privacidade (LGPD).');
        renderLgpd();
      } else if (s === 9) {
        bot.addMsg('chat-bubble-host', 'Confira seus dados antes de enviar para a academia.');
        renderSummary();
      }
      bot.focusCurrentControl();
    }

    return {
      start: function () { reset(); return askStep(); },
      hasProgress: function () { return Boolean(!state.ended && (state.answers.nome || state.step > 0)); },
      isEnded: function () { return Boolean(state.ended); }
    };
  }

  window.FitGestyLeadBotAluno = { createStudentFlow: createStudentFlow };
})();
