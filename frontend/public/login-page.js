/* FitGesty — login-page.js (cena por hora do dia, login por senha e biometria) */
const CENAS_DIA = {
  morning: {
    classe: 'scene-morning',
    frase: 'Bom dia! Primeiros acessos e treinos do dia começando.'
  },
  afternoon: {
    classe: 'scene-afternoon',
    frase: 'Boa tarde! Operação, financeiro e agenda no mesmo painel.'
  },
  night: {
    classe: 'scene-night',
    frase: 'Boa noite! Horário de pico com acessos sob controle.'
  }
};

function calcularPeriodoCena(dataOuHora) {
  let hora;
  if (typeof dataOuHora === 'number' && Number.isFinite(dataOuHora)) {
    hora = Math.floor(dataOuHora);
  } else {
    const dt = dataOuHora instanceof Date ? dataOuHora : new Date();
    hora = Number.isNaN(dt.getTime()) ? new Date().getHours() : dt.getHours();
  }
  if (hora >= 5 && hora < 12) return CENAS_DIA.morning;
  if (hora >= 12 && hora < 18) return CENAS_DIA.afternoon;
  return CENAS_DIA.night;
}

function initLoginPage() {
    if (window.location.search) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    // Login: remove da localStorage qualquer sessão deixada por versões antigas (token/role em localStorage)
    // e a antiga chave de biometria sem verificação criptográfica.
    FG.session.purgeLegacy();
    try { localStorage.removeItem('fit_biometric_cred_id'); } catch (_) {}

    function b64uToBuf(b64u) {
      const pad = '='.repeat((4 - (b64u.length % 4)) % 4);
      const b64 = (b64u + pad).replace(/-/g, '+').replace(/_/g, '/');
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return arr.buffer;
    }

    function bufToB64u(buf) {
      const bytes = new Uint8Array(buf);
      let s = '';
      for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    const passwordInput = document.getElementById('passwordInput');
    document.getElementById('togglePassBtn')?.addEventListener('click', () => {
      passwordInput.type = passwordInput.type === 'password' ? 'text' : 'password';
    });

    const alertBox = document.getElementById('loginAlert');
    function showAlert(msg, type = 'error') {
      alertBox.textContent = msg;
      alertBox.className = `alert-box ${type}`;
    }

    function salvarSessaoERedirecionar(data) {
      // Sessão isolada por aba: token e metadados só em sessionStorage (FG.session, ver session.js).
      // Também apaga do localStorage as chaves de sessão gravadas por versões antigas.
      FG.session.save(data);

      window.location.href = data.redirect || (
        data.role === 'superadmin' ? '/superadmin.html' :
        data.role === 'admin' ? '/admin.html' : '/aluno.html'
      );
    }

    document.getElementById('loginForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      alertBox.className = 'alert-box';
      const submitBtn = document.getElementById('submitBtn');
      const submitLabel = submitBtn.querySelector('span');
      const origSubmitText = submitLabel ? submitLabel.textContent : '';
      submitBtn.disabled = true;
      if (submitLabel) submitLabel.textContent = 'Entrando…';

      const email = document.getElementById('emailInput').value.trim();
      const password = passwordInput.value.trim();
      const academyPicker = document.getElementById('academyPicker');
      const academyId = academyPicker.classList.contains('open')
        ? document.getElementById('academySelect').value
        : undefined;

      try {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, academyId })
        });
        const data = await res.json();

        if (!res.ok) {
          throw new Error(data.error || 'Falha ao autenticar.');
        }

        if (data.multipleAcademies && Array.isArray(data.options)) {
          const sel = document.getElementById('academySelect');
          sel.innerHTML = data.options
            .map(op => `<option value="${FG.escapeHtml(op.academyId)}">${FG.escapeHtml(op.academyName)} (${FG.escapeHtml(op.role)})</option>`)
            .join('');
          academyPicker.classList.add('open');
          showAlert('Mais de uma academia encontrada. Selecione abaixo e clique em Entrar.', 'success');
          submitBtn.disabled = false;
          if (submitLabel && origSubmitText) submitLabel.textContent = origSubmitText;
          return;
        }

        salvarSessaoERedirecionar(data);
      } catch (err) {
        showAlert(err.message, 'error');
        submitBtn.disabled = false;
        if (submitLabel && origSubmitText) submitLabel.textContent = origSubmitText;
      }
    });

    document.getElementById('biometricBtn')?.addEventListener('click', async () => {
      alertBox.className = 'alert-box';
      const emailInput = document.getElementById('emailInput');
      const email = (emailInput?.value || '').trim();
      if (!email) {
        showAlert('Digite seu e-mail para entrar com biometria', 'error');
        emailInput?.focus();
        return;
      }

      if (!window.PublicKeyCredential || !navigator.credentials || typeof navigator.credentials.get !== 'function') {
        showAlert('Este navegador não suporta entrada por biometria.', 'error');
        return;
      }

      const bioBtn = document.getElementById('biometricBtn');
      if (bioBtn) bioBtn.disabled = true;

      try {
        const optRes = await fetch('/api/webauthn/login-options', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email })
        });
        const optData = await optRes.json().catch(() => ({}));
        if (!optRes.ok) {
          throw new Error(optData.error || 'Não foi possível confirmar a biometria.');
        }

        if (!Array.isArray(optData.allowCredentials) || optData.allowCredentials.length === 0) {
          showAlert('Este e-mail não tem biometria cadastrada neste aparelho. Entre com e-mail e senha e cadastre em Perfil.', 'error');
          return;
        }

        const assertion = await navigator.credentials.get({
          publicKey: {
            challenge: b64uToBuf(optData.challenge),
            rpId: optData.rpId,
            allowCredentials: optData.allowCredentials.map(c => ({
              id: b64uToBuf(c.id),
              type: c.type || 'public-key'
            })),
            userVerification: optData.userVerification || 'required',
            timeout: optData.timeout || 60000
          }
        });

        if (!assertion || !assertion.response) {
          throw new Error('Não foi possível confirmar a biometria.');
        }

        const verifyRes = await fetch('/api/webauthn/login-verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            challengeId: optData.challengeId,
            email,
            id: assertion.id,
            rawId: bufToB64u(assertion.rawId),
            clientDataJSON: bufToB64u(assertion.response.clientDataJSON),
            authenticatorData: bufToB64u(assertion.response.authenticatorData),
            signature: bufToB64u(assertion.response.signature),
            userHandle: assertion.response.userHandle ? bufToB64u(assertion.response.userHandle) : null
          })
        });
        const data = await verifyRes.json().catch(() => ({}));
        if (!verifyRes.ok) throw new Error(data.error || 'Não foi possível confirmar a biometria.');

        salvarSessaoERedirecionar(data);
      } catch (err) {
        const msg = err && err.name === 'NotAllowedError'
          ? 'Leitura biométrica cancelada ou tempo esgotado.'
          : (err && err.message) || 'Não foi possível confirmar a biometria.';
        showAlert(msg, 'error');
      } finally {
        if (bioBtn) bioBtn.disabled = false;
      }
    });

    // ── CENA POR HORA DO DIA (LOCAL, ZERO CHAMADAS EXTERNAS) ────────────────
    (function aplicarCenaPorHorario() {
      try { localStorage.removeItem('fit_weather_city'); } catch (_) {}
      const info = calcularPeriodoCena(new Date());
      document.body.classList.remove('scene-morning', 'scene-afternoon', 'scene-night');
      document.body.classList.add(info.classe);
      const greetingText = document.getElementById('sceneGreetingText') || document.getElementById('sceneGreeting');
      if (greetingText) greetingText.textContent = info.frase;
    })();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { calcularPeriodoCena };
}
if (typeof document !== 'undefined') {
  window.FitGestyLogin = { calcularPeriodoCena };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLoginPage);
  } else {
    initLoginPage();
  }
}
