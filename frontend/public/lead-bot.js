/**
 * FitGesty — Consultor B2B para Donos de Academia (Onda 3A)
 * State machine de 10 etapas com navegação de retorno/correção, modo flutuante e embutido.
 * Zero Dependências Externas • Acessibilidade WCAG 2.2 AA • Mobile First
 */
(function () {
  'use strict';

  var SITUACOES = ['Já está em funcionamento', 'Vou inaugurar'];
  var TAMANHOS = ['Até 200 alunos', '200 a 1.000 alunos', 'Mais de 1.000 alunos ou rede'];
  var MODALIDADES = ['Musculação', 'Funcional / Cross', 'Pilates', 'Lutas', 'Bike Indoor', 'Yoga', 'Natação', 'Dança', 'Outras'];
  var OBJETIVOS = ['Gestão financeira & redução de churn', 'Controle de acesso (catraca)', 'Captação de alunos', 'Portal do aluno'];
  // WhatsApp que recebe a conversa ao final do atendimento (DDI 55 + DDD 67).
  var WHATSAPP_DESTINO = '5567984515275';
  var LGPD_TEXTO = 'Seus dados serão usados apenas para este atendimento. Você pode pedir a exclusão a qualquer momento. Se você não virar cliente, guardamos por até 12 meses.';
  var EMAIL_RE = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@]{2,}$/;
  var STEP_META = [
    ['nome', 'Nome completo'], ['whatsapp', 'WhatsApp'], ['email', 'E-mail'],
    ['situacao_negocio', 'Situação da academia'], ['tamanho_alunos', 'Tamanho da operação'],
    ['modalidades', 'Modalidades'], ['objetivo', 'Objetivo principal'],
    ['opcionais', 'Academia / Cidade / Obs.'], ['consentimento_lgpd', 'Consentimento LGPD']
  ];

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function extractUtms() {
    var p = new URLSearchParams(window.location.search);
    return { source: p.get('utm_source'), campaign: p.get('utm_campaign') };
  }

  function getMetadata() {
    var isMobile = /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);
    return {
      device: isMobile ? 'mobile' : 'desktop',
      utms: extractUtms()
    };
  }

  function maskPhone(value) {
    var d = String(value || '').replace(/\D/g, '').slice(0, 11);
    if (d.length <= 2) return d.length ? '(' + d : '';
    if (d.length <= 6) return '(' + d.slice(0, 2) + ') ' + d.slice(2);
    if (d.length <= 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
    return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7, 11);
  }

  function reducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgIcon(paths, className) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (className) svg.setAttribute('class', className);
    paths.forEach(function (d) {
      var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    });
    return svg;
  }

  var singleton = null;

  class FitGestyLeadBot {
    constructor(containerOrOpts) {
      var opts = (containerOrOpts && typeof containerOrOpts === 'object') ? containerOrOpts : { containerId: containerOrOpts || 'fitgesty-chat-container' };
      this.containerId = opts.containerId || 'fitgesty-chat-container';
      this.container = document.getElementById(this.containerId);
      this.embedded = false;
      this.contexto = (opts.contexto === 'demonstracao' || opts.contexto === 'consultor' || opts.contexto === 'aluno')
        ? opts.contexto
        : null;
      this.typingDelayMs = typeof opts.typingDelayMs === 'number' ? opts.typingDelayMs : 260;
      this.answers = { modalidades: [], consentimento_lgpd: false };
      this.studentFlow = null;
      this.currentStep = 0;
      this.returnToSummary = false;
      this.submitted = false;
      this.startTime = new Date();
      this.shellRendered = false;
      this.renderSeq = 0;
      singleton = this;
      if (!opts.skipGlobalTrigger) this.initGlobalTriggerListener();
    }

    initGlobalTriggerListener() {
      if (this._boundClick) return;
      this._boundClick = true;
      document.addEventListener('click', (event) => {
        var trigger = event.target && event.target.closest ? event.target.closest('[data-open-demo-chat]') : null;
        if (!trigger) return;
        event.preventDefault();
        var ctxAttr = trigger.getAttribute('data-chat-context');
        var contexto = ctxAttr || (/demonstra/i.test(trigger.textContent || '') ? 'demonstracao' : 'consultor');
        this.open({ contexto: contexto });
      });
    }

    ensureContainer() {
      if (!this.container) {
        this.container = el('section', 'fitgesty-chat-card');
        this.container.id = this.containerId;
        this.container.setAttribute('aria-label', 'Consultor FitGesty para donos de academia');
        document.body.appendChild(this.container);
      }
      return this.container;
    }

    mount(target, opts) {
      var host = typeof target === 'string' ? document.getElementById(target.replace(/^#/, '')) : target;
      if (!host) return this;
      if (opts && typeof opts.typingDelayMs === 'number') this.typingDelayMs = opts.typingDelayMs;
      if (opts && Object.prototype.hasOwnProperty.call(opts, 'contexto')) {
        this.contexto = (opts.contexto === 'demonstracao' || opts.contexto === 'consultor' || opts.contexto === 'aluno')
          ? opts.contexto : null;
      } else {
        this.contexto = null;
      }
      this.embedded = true;
      if (this.container && this.container.parentNode && this.container.parentNode !== host) this.container.remove();
      this.container = el('section', 'fitgesty-chat-card fitgesty-chat-card--embedded is-open');
      this.container.id = this.containerId;
      this.container.setAttribute('aria-label', 'Assistente FitGesty');
      host.innerHTML = '';
      host.appendChild(this.container);
      this.renderShell();
      this.startConversation();
      return this;
    }

    open(opts) {
      var o = opts || {};
      if (typeof o.typingDelayMs === 'number') this.typingDelayMs = o.typingDelayMs;
      var validos = { demonstracao: 1, consultor: 1, aluno: 1 };
      var nextCtx = validos[o.contexto] ? o.contexto : (o.contexto === 'escolha' ? null : this.contexto);
      var ctxChanged = nextCtx !== this.contexto;
      this.contexto = nextCtx;

      var card = this.ensureContainer();
      card.classList.add('is-open');
      if (!this.embedded) card.style.display = 'block';
      if (typeof card.scrollIntoView === 'function') {
        card.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
      }

      var emInicio = !this.answers.nome && !(this.studentFlow && this.studentFlow.hasProgress());
      var foiEncerrado = Boolean(this.studentFlow && typeof this.studentFlow.isEnded === 'function' && this.studentFlow.isEnded());
      if (!this.shellRendered) {
        this.renderShell();
        this.startConversation();
      } else if ((ctxChanged && emInicio && !this.submitted) || foiEncerrado) {
        this.startConversation();
      } else {
        this.focusCurrentControl();
      }
      return this;
    }

    close() {
      if (this.container && !this.embedded) {
        this.container.classList.remove('is-open');
        this.container.style.display = 'none';
      }
    }

    renderShell() {
      var card = this.ensureContainer();
      card.innerHTML = '';

      var header = el('div', 'chat-header');
      var avatarWrap = el('div', 'chat-avatar-wrapper');
      var avatarImg = el('img', 'chat-avatar');
      avatarImg.src = 'assets/icon-128.png';
      avatarImg.alt = 'FitGesty';
      avatarWrap.appendChild(avatarImg);

      var info = el('div', 'chat-header-info');
      info.appendChild(el('h3', 'chat-host-name', 'Consultor FitGesty'));
      var statusText = el('p', 'chat-status-text');
      statusText.appendChild(svgIcon(['M12 6v6l4 2', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z'], 'chat-status-icon'));
      this.subtitleEl = el('span', '', 'Assistente automático');
      statusText.appendChild(this.subtitleEl);
      info.appendChild(statusText);

      this.stepCounterEl = el('span', 'chat-step-counter', '1 / 10');
      var closeBtn = el('button', this.embedded ? 'chat-close-btn is-hidden' : 'chat-close-btn', '×');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Fechar janela do consultor');
      closeBtn.addEventListener('click', () => this.close());

      header.appendChild(avatarWrap);
      header.appendChild(info);
      header.appendChild(this.stepCounterEl);
      header.appendChild(closeBtn);

      var progressBar = el('div', 'chat-progress-bar');
      this.progressFillEl = el('div', 'chat-progress-fill');
      progressBar.appendChild(this.progressFillEl);

      this.messagesEl = el('div', 'chat-messages');
      this.messagesEl.setAttribute('role', 'log');
      this.messagesEl.setAttribute('aria-live', 'polite');
      this.inputAreaEl = el('div', 'chat-input-area');

      card.appendChild(header);
      card.appendChild(progressBar);
      card.appendChild(this.messagesEl);
      card.appendChild(this.inputAreaEl);
      this.shellRendered = true;
    }

    setSubtitle(texto) { if (this.subtitleEl) this.subtitleEl.textContent = String(texto || ''); }

    startConversation() {
      this.messagesEl.innerHTML = '';
      if (this.inputAreaEl) { this.inputAreaEl.innerHTML = ''; this.inputAreaEl.hidden = false; }
      this.currentStep = 0;
      this.returnToSummary = false;
      this.submitted = false;
      this.answers = { modalidades: [], consentimento_lgpd: false };
      this.studentFlow = null;
      if (!this.contexto) return this.renderRolePickerStep();
      if (this.contexto === 'aluno' && window.FitGestyLeadBotAluno) {
        this.setSubtitle('Assistente automático · seus dados ficam registrados no funil da academia');
        this.studentFlow = window.FitGestyLeadBotAluno.createStudentFlow(this, {
          el: el, svgIcon: svgIcon, maskPhone: maskPhone, EMAIL_RE: EMAIL_RE,
          MODALIDADES: MODALIDADES, getMetadata: getMetadata
        });
        return this.studentFlow.start();
      }
      this.setSubtitle('Assistente automático · seus dados ficam registrados no nosso funil');
      this.askCurrentStep();
    }

    renderRolePickerStep() {
      this.renderSeq++;
      this.setSubtitle('Assistente automático');
      if (this.progressFillEl) this.progressFillEl.style.width = '10%';
      if (this.stepCounterEl) this.stepCounterEl.textContent = 'Início';
      this.addMsg('chat-bubble-host', 'Como podemos ajudar?');
      var wrap = el('div', 'chat-quick-replies');
      [
        ['consultor', 'Tenho uma academia'],
        ['aluno', 'Quero treinar em uma academia']
      ].forEach((opt) => {
        var btn = el('button', 'chat-quick-btn', opt[1]);
        btn.type = 'button';
        btn.addEventListener('click', () => {
          this.contexto = opt[0];
          this.startConversation();
        });
        wrap.appendChild(btn);
      });
      this.inputAreaEl.appendChild(wrap);
      this.focusCurrentControl();
    }

    updateProgress() {
      var stepNum = Math.min(10, this.currentStep + 1);
      if (this.progressFillEl) this.progressFillEl.style.width = Math.round((stepNum / 10) * 100) + '%';
      if (this.stepCounterEl) this.stepCounterEl.textContent = stepNum + ' / 10';
    }

    async simulateTyping(seq) {
      var delay = reducedMotion() ? 0 : this.typingDelayMs;
      if (delay <= 0) return seq === this.renderSeq;
      var typingEl = el('div', 'chat-bubble chat-bubble-typing');
      typingEl.setAttribute('aria-hidden', 'true');
      typingEl.appendChild(el('span', 'typing-dot'));
      typingEl.appendChild(el('span', 'typing-dot'));
      typingEl.appendChild(el('span', 'typing-dot'));
      this.messagesEl.appendChild(typingEl);
      this.scrollToBottom();
      await new Promise((res) => setTimeout(res, delay));
      typingEl.remove();
      return seq === this.renderSeq;
    }

    scrollToBottom() {
      if (this.messagesEl) this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
    }

    addMsg(kind, text) {
      var msg = el('div', 'chat-bubble ' + kind, text);
      this.messagesEl.appendChild(msg);
      this.scrollToBottom();
    }

    showError(message) {
      var old = this.inputAreaEl.querySelector('.chat-feedback-msg');
      if (old) old.remove();
      var box = el('div', 'chat-feedback-msg');
      box.setAttribute('role', 'alert');
      box.appendChild(svgIcon(['M12 9v4', 'M12 17h.01', 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z'], 'chat-feedback-icon'));
      box.appendChild(el('span', '', message));
      this.inputAreaEl.prepend(box);
    }

    createBackButton(targetStep) {
      var back = el('button', 'chat-back-btn', '← Voltar e corrigir anterior');
      back.type = 'button';
      back.setAttribute('aria-label', 'Voltar para corrigir a resposta anterior');
      back.addEventListener('click', () => {
        this.returnToSummary = false;
        this.currentStep = typeof targetStep === 'number' ? targetStep : Math.max(0, this.currentStep - 1);
        this.askCurrentStep();
      });
      return back;
    }

    advanceFrom(stepIdx) {
      if (this.returnToSummary) {
        this.returnToSummary = false;
        this.currentStep = 9;
      } else {
        this.currentStep = stepIdx + 1;
      }
      this.askCurrentStep();
    }

    focusCurrentControl() {
      if (!this.inputAreaEl) return;
      var ctrl = this.inputAreaEl.querySelector('input, textarea, button.chat-quick-btn, button.chat-chip-btn, button.chat-primary-btn');
      if (ctrl && typeof ctrl.focus === 'function') ctrl.focus();
    }

    openingPrompt() {
      return this.contexto === 'demonstracao'
        ? 'Olá! Vamos registrar seu interesse no FitGesty. Poucas perguntas rápidas — qual é o seu nome completo?'
        : 'Olá! Sou o consultor FitGesty para gestores de academia. Poucas perguntas objetivas para entendermos sua operação — qual é o seu nome completo?';
    }

    async askCurrentStep() {
      var seq = ++this.renderSeq;
      this.inputAreaEl.innerHTML = '';
      this.updateProgress();
      if (!(await this.simulateTyping(seq))) return;

      var s = this.currentStep;
      if (s === 0) {
        this.addMsg('chat-bubble-host', this.openingPrompt());
        this.renderTextStep('Nome completo (nome e sobrenome)', 'Ex.: Carlos Henrique Souza', 'text', this.answers.nome, 120, false, null, (val) => {
          if (val.trim().split(/\s+/).filter(Boolean).length < 2 || val.trim().length > 120) {
            return this.showError('Informe seu nome completo (nome e sobrenome, até 120 caracteres).');
          }
          this.answers.nome = val.trim();
          this.addMsg('chat-bubble-user', this.answers.nome);
          this.advanceFrom(0);
        });
      } else if (s === 1) {
        this.addMsg('chat-bubble-host', 'Qual é o seu WhatsApp com DDD?');
        this.renderTextStep('WhatsApp com DDD', '(00) 00000-0000', 'tel', this.answers.whatsapp ? maskPhone(this.answers.whatsapp) : '', 20, true, maskPhone, (val) => {
          var digits = val.replace(/\D/g, '');
          if (digits.length < 10 || digits.length > 11) return this.showError('Informe um WhatsApp válido com DDD (10 ou 11 dígitos).');
          this.answers.whatsapp = maskPhone(digits);
          this.addMsg('chat-bubble-user', this.answers.whatsapp);
          this.advanceFrom(1);
        });
      } else if (s === 2) {
        this.addMsg('chat-bubble-host', 'Qual é o seu melhor e-mail para enviarmos a proposta e os detalhes?');
        this.renderTextStep('E-mail', 'Seu e-mail', 'email', this.answers.email, 160, true, null, (val) => {
          var clean = val.trim().toLowerCase();
          if (clean.length > 160 || !EMAIL_RE.test(clean)) return this.showError('Informe um endereço de e-mail válido.');
          this.answers.email = clean;
          this.addMsg('chat-bubble-user', clean);
          this.advanceFrom(2);
        });
      } else if (s === 3) {
        this.addMsg('chat-bubble-host', 'Sobre o seu negócio hoje, em que momento a academia está?');
        this.renderQuickReplies(SITUACOES, 3, (val) => { this.answers.situacao_negocio = val; this.addMsg('chat-bubble-user', val); this.advanceFrom(3); });
      } else if (s === 4) {
        this.addMsg('chat-bubble-host', 'Qual é o tamanho atual da operação em alunos ativos?');
        this.renderQuickReplies(TAMANHOS, 4, (val) => { this.answers.tamanho_alunos = val; this.addMsg('chat-bubble-user', val); this.advanceFrom(4); });
      } else if (s === 5) {
        this.addMsg('chat-bubble-host', 'Quais modalidades vocês oferecem? Pode marcar uma ou mais e clicar em Continuar.');
        this.renderModalidadesStep();
      } else if (s === 6) {
        this.addMsg('chat-bubble-host', 'Qual é o seu principal objetivo com o sistema neste momento?');
        this.renderQuickReplies(OBJETIVOS, 6, (val) => { this.answers.objetivo = val; this.addMsg('chat-bubble-user', val); this.advanceFrom(6); });
      } else if (s === 7) {
        this.addMsg('chat-bubble-host', 'Quer adiantar o nome da academia, cidade ou alguma observação? (Opcional — pode pular se preferir.)');
        this.renderOptionalsStep();
      } else if (s === 8) {
        this.addMsg('chat-bubble-host', 'Antes de revisar e enviar, precisamos da sua confirmação de privacidade (LGPD).');
        this.renderLgpdStep();
      } else if (s === 9) {
        this.addMsg('chat-bubble-host', 'Confira o resumo das suas respostas abaixo. Se estiver tudo certo, clique em Enviar pelo WhatsApp — abriremos uma nova guia com a mensagem pronta.');
        this.renderSummaryStep();
      }
      this.focusCurrentControl();
    }

    renderTextStep(labelTxt, placeholder, type, initialVal, maxLen, showBack, maskFn, onSubmit) {
      var form = el('form', 'chat-input-form');
      var group = el('div', 'chat-field-group');
      var label = el('label', 'chat-field-label', labelTxt);
      var id = 'fg-bot-input-' + this.currentStep;
      label.setAttribute('for', id);

      var row = el('div', 'chat-input-row');
      var input = el('input', 'chat-text-input');
      input.id = id;
      input.type = type;
      input.placeholder = placeholder;
      input.value = initialVal || '';
      input.required = true;
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('maxlength', String(maxLen));
      if (maskFn) input.addEventListener('input', () => { input.value = maskFn(input.value); });

      var submit = el('button', 'chat-send-btn', 'Continuar');
      submit.type = 'submit';
      submit.setAttribute('aria-label', 'Enviar resposta e continuar');
      row.appendChild(input);
      row.appendChild(submit);
      group.appendChild(label);
      group.appendChild(row);
      form.appendChild(group);

      if (showBack) {
        var actions = el('div', 'chat-actions-bar');
        actions.appendChild(this.createBackButton());
        form.appendChild(actions);
      }
      form.addEventListener('submit', (e) => { e.preventDefault(); onSubmit(input.value); });
      this.inputAreaEl.appendChild(form);
    }

    renderQuickReplies(options, stepIdx, onSelect) {
      var wrap = el('div', 'chat-quick-replies');
      options.forEach((opt) => {
        var btn = el('button', 'chat-quick-btn', opt);
        btn.type = 'button';
        btn.setAttribute('aria-label', opt);
        btn.addEventListener('click', () => onSelect(opt));
        wrap.appendChild(btn);
      });
      this.inputAreaEl.appendChild(wrap);
      if (stepIdx > 0) {
        var actions = el('div', 'chat-actions-bar');
        actions.appendChild(this.createBackButton());
        this.inputAreaEl.appendChild(actions);
      }
    }

    renderModalidadesStep() {
      var selected = new Set(Array.isArray(this.answers.modalidades) ? this.answers.modalidades : []);
      var grid = el('div', 'chat-chips-grid');
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-label', 'Modalidades da academia');

      var sync = (btn, mod) => {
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

      MODALIDADES.forEach((mod) => {
        var btn = el('button', 'chat-chip-btn');
        btn.type = 'button';
        sync(btn, mod);
        btn.addEventListener('click', () => {
          if (selected.has(mod)) selected.delete(mod); else selected.add(mod);
          sync(btn, mod);
        });
        grid.appendChild(btn);
      });

      var actions = el('div', 'chat-actions-bar');
      actions.appendChild(this.createBackButton());
      var right = el('div', 'chat-actions-right');
      var nextBtn = el('button', 'chat-primary-btn', 'Continuar');
      nextBtn.type = 'button';
      nextBtn.addEventListener('click', () => {
        if (selected.size < 1) return this.showError('Selecione pelo menos 1 modalidade para continuar.');
        this.answers.modalidades = Array.from(selected);
        this.addMsg('chat-bubble-user', this.answers.modalidades.join(', '));
        this.advanceFrom(5);
      });
      right.appendChild(nextBtn);
      actions.appendChild(right);
      this.inputAreaEl.appendChild(grid);
      this.inputAreaEl.appendChild(actions);
    }

    renderOptionalsStep() {
      var form = el('form', 'chat-optionals-form');
      var mk = (id, lbl, ph, val, max, area) => {
        var g = el('div', 'chat-field-group');
        var l = el('label', 'chat-field-label', lbl);
        l.setAttribute('for', id);
        var ctrl = el(area ? 'textarea' : 'input', area ? 'chat-textarea' : 'chat-text-input');
        ctrl.id = id;
        if (!area) ctrl.type = 'text';
        ctrl.placeholder = ph;
        ctrl.value = val || '';
        ctrl.setAttribute('maxlength', String(max));
        g.appendChild(l);
        g.appendChild(ctrl);
        form.appendChild(g);
        return ctrl;
      };

      var fAcad = mk('fg-opt-academia', 'Nome da academia (opcional)', 'Ex.: Academia Movimento', this.answers.nome_academia, 120, false);
      var fCidade = mk('fg-opt-cidade', 'Cidade (opcional)', 'Ex.: Campo Grande - MS', this.answers.cidade, 80, false);
      var fObs = mk('fg-opt-obs', 'Observação (opcional)', 'Algo que queira adiantar para a conversa...', this.answers.observacao, 500, true);

      var actions = el('div', 'chat-actions-bar');
      actions.appendChild(this.createBackButton());
      var right = el('div', 'chat-actions-right');
      var skipBtn = el('button', 'chat-secondary-btn', 'Pular');
      skipBtn.type = 'button';
      skipBtn.addEventListener('click', () => {
        this.answers.nome_academia = ''; this.answers.cidade = ''; this.answers.observacao = '';
        this.addMsg('chat-bubble-user', 'Pular opcionais');
        this.advanceFrom(7);
      });
      var nextBtn = el('button', 'chat-primary-btn', 'Continuar');
      nextBtn.type = 'submit';
      right.appendChild(skipBtn); right.appendChild(nextBtn); actions.appendChild(right); form.appendChild(actions);

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        var acad = fAcad.value.trim(), cid = fCidade.value.trim(), obs = fObs.value.trim();
        if (acad.length > 120) return this.showError('Nome da academia deve ter no máximo 120 caracteres.');
        if (cid.length > 80) return this.showError('Cidade deve ter no máximo 80 caracteres.');
        if (obs.length > 500) return this.showError('Observação deve ter no máximo 500 caracteres.');
        this.answers.nome_academia = acad; this.answers.cidade = cid; this.answers.observacao = obs;
        this.addMsg('chat-bubble-user', [acad, cid, obs].filter(Boolean).join(' • ') || 'Sem informações adicionais');
        this.advanceFrom(7);
      });
      this.inputAreaEl.appendChild(form);
    }

    renderLgpdStep() {
      var form = el('form', 'chat-lgpd-form');
      var label = el('label', 'chat-lgpd-box');
      label.setAttribute('for', 'fg-lgpd-consent');
      var chk = el('input', 'chat-lgpd-checkbox');
      chk.type = 'checkbox'; chk.id = 'fg-lgpd-consent'; chk.checked = Boolean(this.answers.consentimento_lgpd);
      chk.addEventListener('change', () => { this.answers.consentimento_lgpd = Boolean(chk.checked); });
      label.appendChild(chk); label.appendChild(el('span', 'chat-lgpd-text', LGPD_TEXTO));
      form.appendChild(label);

      var actions = el('div', 'chat-actions-bar');
      actions.appendChild(this.createBackButton());
      var right = el('div', 'chat-actions-right');
      var nextBtn = el('button', 'chat-primary-btn', 'Revisar respostas');
      nextBtn.type = 'button';
      nextBtn.addEventListener('click', () => {
        if (!chk.checked) return this.showError('Marque a caixa de consentimento para prosseguir.');
        this.answers.consentimento_lgpd = true;
        this.addMsg('chat-bubble-user', 'Concordo com o uso dos dados para este atendimento');
        this.advanceFrom(8);
      });
      right.appendChild(nextBtn); actions.appendChild(right); form.appendChild(actions);
      this.inputAreaEl.appendChild(form);
    }

    renderSummaryStep() {
      var card = el('div', 'chat-summary-card');
      card.appendChild(el('h4', 'chat-summary-title', 'Resumo do seu atendimento'));
      var list = el('ul', 'chat-summary-list');
      [
        ['Nome', this.answers.nome], ['WhatsApp', this.answers.whatsapp], ['E-mail', this.answers.email],
        ['Situação', this.answers.situacao_negocio], ['Operação', this.answers.tamanho_alunos],
        ['Modalidades', (this.answers.modalidades || []).join(', ')], ['Objetivo', this.answers.objetivo],
        ['Academia', this.answers.nome_academia || 'Não informado'], ['Cidade', this.answers.cidade || 'Não informado'],
        ['Observação', this.answers.observacao || 'Nenhuma'], ['Consentimento LGPD', this.answers.consentimento_lgpd ? 'Confirmado' : 'Pendente']
      ].forEach((pair) => {
        var li = el('li', 'chat-summary-item');
        li.appendChild(el('span', 'chat-summary-key', pair[0]));
        li.appendChild(el('span', 'chat-summary-val', pair[1] || '—'));
        list.appendChild(li);
      });
      card.appendChild(list);

      var editPicker = el('div', 'chat-edit-picker');
      editPicker.hidden = true;
      STEP_META.slice(0, 8).forEach((m, idx) => {
        var b = el('button', 'chat-secondary-btn', m[1]);
        b.type = 'button';
        b.addEventListener('click', () => { this.returnToSummary = true; this.currentStep = idx; this.askCurrentStep(); });
        editPicker.appendChild(b);
      });
      card.appendChild(editPicker);

      var actions = el('div', 'chat-actions-bar');
      actions.appendChild(this.createBackButton(8));
      var right = el('div', 'chat-actions-right');
      var fixBtn = el('button', 'chat-secondary-btn', 'Corrigir');
      fixBtn.type = 'button';
      fixBtn.setAttribute('aria-expanded', 'false');
      fixBtn.addEventListener('click', () => {
        var open = editPicker.hidden; editPicker.hidden = !open;
        fixBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      var sendBtn = el('button', 'chat-primary-btn', 'Enviar pelo WhatsApp');
      sendBtn.type = 'button';
      sendBtn.addEventListener('click', () => this.submitLead(sendBtn));
      right.appendChild(fixBtn); right.appendChild(sendBtn); actions.appendChild(right);
      this.inputAreaEl.appendChild(card); this.inputAreaEl.appendChild(actions);
    }

    buildPayload() {
      return {
        nome: this.answers.nome, whatsapp: this.answers.whatsapp, email: this.answers.email,
        situacao_negocio: this.answers.situacao_negocio, tamanho_alunos: this.answers.tamanho_alunos,
        modalidades: Array.isArray(this.answers.modalidades) ? this.answers.modalidades.slice() : [],
        objetivo: this.answers.objetivo, nome_academia: this.answers.nome_academia || null,
        cidade: this.answers.cidade || null, observacao: this.answers.observacao || null,
        consentimento_lgpd: this.answers.consentimento_lgpd === true, metadata: getMetadata(this.startTime)
      };
    }

    buildWhatsappMessage() {
      var a = this.answers;
      var linhas = [
        'Olá! Vim pelo site da FitGesty e gostaria de tirar dúvidas sobre o sistema para a minha academia.',
        '',
        '*Nome:* ' + a.nome,
        '*WhatsApp:* ' + a.whatsapp,
        '*E-mail:* ' + a.email,
        '*Situação:* ' + a.situacao_negocio,
        '*Operação:* ' + a.tamanho_alunos,
        '*Modalidades:* ' + (a.modalidades || []).join(', '),
        '*Objetivo:* ' + a.objetivo
      ];
      if (a.nome_academia) linhas.push('*Academia:* ' + a.nome_academia);
      if (a.cidade) linhas.push('*Cidade:* ' + a.cidade);
      if (a.observacao) linhas.push('*Observação:* ' + a.observacao);
      return linhas.join('\n');
    }

    whatsappUrl() {
      return 'https://wa.me/' + WHATSAPP_DESTINO + '?text=' + encodeURIComponent(this.buildWhatsappMessage());
    }

    async submitLead(sendBtn) {
      if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = 'Enviando...'; }
      // A guia é aberta no próprio clique (antes do fetch) para o navegador não bloquear o pop-up.
      var tab = null;
      try {
        if (typeof window.open === 'function') {
          tab = window.open('about:blank', '_blank');
          if (tab) tab.opener = null;
        }
      } catch (_) { tab = null; }

      // Registro no funil é "melhor esforço": a conversa no WhatsApp acontece de qualquer forma.
      try {
        var res = await fetch('/api/leads/capturar', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.buildPayload())
        });
        await res.json().catch(() => ({}));
      } catch (_) { /* segue para o WhatsApp mesmo assim */ }

      var url = this.whatsappUrl();
      var aberto = false;
      try {
        if (tab && !tab.closed) { tab.location.href = url; aberto = true; }
      } catch (_) { aberto = false; }

      this.submitted = true;
      this.inputAreaEl.innerHTML = '';
      if (this.progressFillEl) this.progressFillEl.style.width = '100%';
      this.addMsg('chat-bubble-host', 'Perfeito, ' + this.answers.nome + '! ' + (aberto
        ? 'Abrimos o WhatsApp em uma nova guia com as respostas já escritas — é só enviar a mensagem.'
        : 'Seu navegador bloqueou a nova guia. Use o botão abaixo para abrir o WhatsApp com as respostas já escritas.'));
      this.renderNextStepsCard(url);
    }

    renderNextStepsCard(whatsUrl) {
      var ctaBox = el('div', 'chat-completion-cta');
      var badge = el('p', 'chat-success-badge');
      badge.appendChild(svgIcon(['M20 6L9 17l-5-5'], 'chat-feedback-icon'));
      badge.appendChild(el('span', '', 'Solicitação confirmada com sucesso!'));

      var nextBox = el('div', 'chat-next-steps');
      nextBox.appendChild(el('h4', 'chat-next-title', 'O que acontece depois'));
      var ol = el('ol', 'chat-next-list');
      [
        ['Registro: ', 'seus dados ficaram registrados no funil de atendimento da FitGesty.'],
        ['Análise: ', 'nossa equipe acompanha os cadastros no painel de leads.'],
        ['Valores abertos: ', 'quando você pedir, a proposta mostra implantação, mensalidade e taxas.']
      ].forEach((s) => {
        var li = el('li');
        li.appendChild(el('strong', '', s[0]));
        li.appendChild(el('span', '', s[1]));
        ol.appendChild(li);
      });
      nextBox.appendChild(ol);
      ctaBox.appendChild(badge);
      ctaBox.appendChild(nextBox);
      if (whatsUrl) {
        var wa = el('a', 'chat-primary-btn', 'Abrir WhatsApp');
        wa.href = whatsUrl;
        wa.target = '_blank';
        wa.rel = 'noopener noreferrer';
        wa.style.display = 'inline-block';
        wa.style.textAlign = 'center';
        wa.style.textDecoration = 'none';
        ctaBox.appendChild(wa);
      }
      ctaBox.appendChild(el('p', 'chat-next-note', 'Seus dados serão usados apenas para responder a este atendimento.'));
      this.messagesEl.appendChild(ctaBox);
      if (this.inputAreaEl) this.inputAreaEl.hidden = true;
      this.scrollToBottom();
    }
  }

  FitGestyLeadBot.getInstance = function () { return singleton || new FitGestyLeadBot(); };
  FitGestyLeadBot.open = function (opts) { return FitGestyLeadBot.getInstance().open(opts); };
  FitGestyLeadBot.mount = function (target, opts) { return FitGestyLeadBot.getInstance().mount(target, opts); };
  FitGestyLeadBot.close = function () { return FitGestyLeadBot.getInstance().close(); };

  window.FitGestyLeadBot = FitGestyLeadBot;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => FitGestyLeadBot.getInstance());
  else FitGestyLeadBot.getInstance();
})();
