/* FitGesty — navegação da área do aluno (antes inline em aluno.html; Onda 9). */
    function switchAlunoView(viewId) {
      document.querySelectorAll('.view-panel').forEach(p => p.classList.remove('active'));
      const target = document.getElementById(viewId);
      if (target) target.classList.add('active');
      document.querySelectorAll('.fg-sidebar .fg-nav-item, .fg-bottom-nav .fg-bottom-item').forEach(btn => {
        const active = btn.getAttribute('data-view') === viewId;
        btn.classList.toggle('active', active);
        if (active) {
          const c = document.getElementById('alunoTopCrumb');
          if (c) c.textContent = btn.getAttribute('data-crumb') || 'Visão geral';
        }
      });
      document.getElementById('appSidebar')?.classList.remove('open');
    }
    // Logout real: revoga o token no servidor e limpa a sessão desta aba (ver session.js).
    function logoutAluno() {
      try {
        const uid = FG.session.get('fit_user_id') || 'default';
        [
          `fitgesty_fichas_v2_${uid}`,
          `fitgesty_fichas_v2_${uid}_ativa`,
          `fitgesty_xp_exercicios_${uid}`,
          `fitgesty_treino_cron_${uid}`,
          'fit_biometric_cred_id'
        ].forEach((k) => {
          try { localStorage.removeItem(k); } catch (_) {}
          try { sessionStorage.removeItem(k); } catch (_) {}
        });
      } catch (_) {}
      return FG.logout('/login.html');
    }
