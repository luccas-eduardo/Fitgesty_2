(function initFitGestyLanding() {
  'use strict';

  var reducedMotionQuery = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };

  function prefersReducedMotion() {
    return Boolean(reducedMotionQuery && reducedMotionQuery.matches);
  }

  function setupMobileMenu() {
    var toggle = document.getElementById('mobileMenuBtn');
    var drawer = document.getElementById('mobileNavDrawer');
    if (!toggle || !drawer) return;

    function setOpen(open) {
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute(
        'aria-label',
        open ? 'Fechar menu de navegação' : 'Abrir menu de navegação'
      );
      if (open) {
        drawer.removeAttribute('hidden');
      } else {
        drawer.setAttribute('hidden', '');
      }
    }

    toggle.addEventListener('click', function () {
      var isOpen = toggle.getAttribute('aria-expanded') === 'true';
      setOpen(!isOpen);
    });

    drawer.addEventListener('click', function (event) {
      var target = event.target.closest('a, button');
      if (target) {
        setOpen(false);
      }
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
        setOpen(false);
        toggle.focus();
      }
    });

    document.addEventListener('click', function (event) {
      if (toggle.getAttribute('aria-expanded') !== 'true') return;
      if (!drawer.contains(event.target) && !toggle.contains(event.target)) {
        setOpen(false);
      }
    });
  }

  function setupConsultorEmbed() {
    var mountEl = document.getElementById('consultor-chat');
    var allowChatFocus = false;

    if (mountEl) {
      mountEl.addEventListener('pointerdown', function () { allowChatFocus = true; }, true);
      mountEl.addEventListener('keydown', function () { allowChatFocus = true; }, true);
      mountEl.addEventListener('click', function () { allowChatFocus = true; }, true);

      var origFocus = HTMLElement.prototype.focus;
      HTMLElement.prototype.focus = function (opts) {
        if (!allowChatFocus && mountEl.contains(this)) {
          return;
        }
        return origFocus.apply(this, arguments);
      };
    }

    if (mountEl && window.FitGestyLeadBot && typeof window.FitGestyLeadBot.mount === 'function') {
      window.FitGestyLeadBot.mount(mountEl);
    }

    var ctaButtons = document.querySelectorAll('[data-cta-context]');
    ctaButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        allowChatFocus = true;
        var ctx = btn.getAttribute('data-cta-context') || 'demonstracao';
        var consultorSection = document.getElementById('consultor');
        if (consultorSection) {
          consultorSection.scrollIntoView({
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            block: 'start'
          });
        }
        if (window.FitGestyLeadBot && typeof window.FitGestyLeadBot.open === 'function') {
          window.FitGestyLeadBot.open({ contexto: ctx });
        }
      });
    });
  }

  function setupRevealObserver() {
    var items = Array.prototype.slice.call(document.querySelectorAll('.lp-reveal'));
    if (!items.length) return;

    if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') {
      items.forEach(function (el) {
        el.classList.add('is-visible');
      });
      return;
    }

    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 }
    );

    items.forEach(function (el) {
      observer.observe(el);
    });
  }

  function setupPrivacidadeForm() {
    var form = document.getElementById('formPrivacidade');
    if (!form) return;
    var status = document.getElementById('privStatus');
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var dados = new FormData(form);
      var corpo = {
        nome: dados.get('nome') || '',
        contato: dados.get('contato') || '',
        tipo: dados.get('tipo') || '',
        observacao: dados.get('observacao') || ''
      };
      status.textContent = 'Enviando...';
      fetch('/api/privacidade/pedidos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo)
      })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (data) {
            return { ok: res.ok, data: data };
          });
        })
        .then(function (r) {
          if (r.ok) {
            status.textContent = r.data.mensagem || 'Pedido registrado.';
            form.reset();
          } else {
            status.textContent = r.data.error || 'Não foi possível enviar agora. Tente novamente.';
          }
        })
        .catch(function () {
          status.textContent = 'Sem conexão. Tente novamente.';
        });
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    setupMobileMenu();
    setupConsultorEmbed();
    setupPrivacidadeForm();
    setupRevealObserver();
  });
})();
