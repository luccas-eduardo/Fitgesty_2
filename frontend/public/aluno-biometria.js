/*
  =============================================================================
  FitGesty — Biometria WebAuthn no Perfil do Aluno (aluno-biometria.js)
  - Fluxo real: register-options -> navigator.credentials.create -> register-verify
  - Usa getPublicKey(), getAuthenticatorData() e getPublicKeyAlgorithm()
  - Lista aparelhos cadastrados e permite remover com confirmação na tela
  - CSP estrita (sem unsafe-inline, sem innerHTML não escapado, sem localStorage)
  =============================================================================
*/
(function () {
  'use strict';

  const AVISO_FIXO = 'Cadastre só no seu aparelho pessoal: qualquer digital ou rosto cadastrado no aparelho consegue usar esta biometria.';
  const MSG_EXIGE_SENHA = 'Por segurança, entre com e-mail e senha para cadastrar a biometria.';
  const MSG_NAVEGADOR_ANTIGO = 'Atualize o navegador para usar a biometria.';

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

  function lerAmrDoToken() {
    let manterDesabilitado = false;
    try {
      const token = window.FG && FG.session && FG.session.token();
      if (!token) return null;
      const parts = String(token).split('.');
      if (parts.length !== 3) return null;
      const pad = '='.repeat((4 - (parts[1].length % 4)) % 4);
      const b64 = (parts[1] + pad).replace(/-/g, '+').replace(/_/g, '/');
      const payload = JSON.parse(atob(b64));
      return payload && payload.amr ? String(payload.amr) : null;
    } catch {
      return null;
    }
  }

  function el(tag, texto, classe) {
    const node = document.createElement(tag);
    if (texto !== undefined && texto !== null) node.textContent = String(texto);
    if (classe) node.className = classe;
    return node;
  }

  function formatarData(iso) {
    if (!iso) return 'Nunca usado';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  function notificar(msg, tipo) {
    const msgEl = document.getElementById('biometricStatusMsg');
    if (msgEl) {
      msgEl.textContent = msg || '';
      msgEl.className = tipo === 'error' ? 'fg-st-26 fg-u-15' : 'fg-st-26';
    }
    if (typeof window.showToast === 'function' && msg) {
      window.showToast(msg, tipo === 'error' ? 'error' : 'success');
    }
  }

  async function apiBio(url, method = 'GET', body = null) {
    const opts = { method, headers: {} };
    if (body !== null) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await FG.apiFetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'Não foi possível concluir a operação.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function garantirElementos() {
    const btn = document.getElementById('btnRegisterBiometric');
    if (!btn) return null;
    const card = btn.closest('.fg-card') || btn.parentElement;
    if (!card) return null;

    let aviso = document.getElementById('biometriaAviso');
    if (!aviso) {
      aviso = el('p', AVISO_FIXO, 'fg-u-09');
      aviso.id = 'biometriaAviso';
      card.appendChild(aviso);
    } else {
      aviso.textContent = AVISO_FIXO;
    }

    let listaWrap = document.getElementById('biometriaListaWrap');
    let lista = document.getElementById('biometriaLista');
    if (!lista) {
      listaWrap = el('div', null, 'fg-u-22');
      listaWrap.id = 'biometriaListaWrap';
      listaWrap.appendChild(el('h4', 'Aparelhos com biometria', 'fg-u-23'));
      lista = el('div', null, 'fg-u-01');
      lista.id = 'biometriaLista';
      listaWrap.appendChild(lista);
      card.appendChild(listaWrap);
    }

    return { btn, card, lista };
  }

  function renderLista(listaEl, itens) {
    if (!listaEl) return;
    listaEl.textContent = '';

    if (!Array.isArray(itens) || itens.length === 0) {
      listaEl.appendChild(el('p', 'Nenhum aparelho cadastrado ainda.', 'fg-u-20'));
      return;
    }

    itens.forEach((item) => {
      const linha = el('div', null, 'fg-u-29');

      const topo = el('div', null, 'fg-u-02');
      const info = el('div', null, 'fg-u-22');
      info.appendChild(el('div', item.label || 'Aparelho', 'fg-u-30'));
      const meta = `Cadastro: ${formatarData(item.created_at)} • Último uso: ${formatarData(item.last_used_at)}`;
      info.appendChild(el('div', meta, 'fg-u-31'));
      topo.appendChild(info);

      const acoes = el('div', null, 'fg-u-21');
      const btnRemover = el('button', 'Remover', 'fg-btn fg-btn-danger');
      btnRemover.type = 'button';
      btnRemover.setAttribute('data-cred-remover', String(item.id));
      acoes.appendChild(btnRemover);
      topo.appendChild(acoes);
      linha.appendChild(topo);

      btnRemover.addEventListener('click', async () => {
        const confirmar = window.FGAcoes && typeof window.FGAcoes.confirmar === 'function'
          ? () => window.FGAcoes.confirmar('Remover este aparelho da biometria?', 'Remover')
          : () => Promise.resolve(true);
        const aceitou = await confirmar();
        if (!aceitou) return;
        btnRemover.disabled = true;
        try {
          await apiBio(`/api/webauthn/credenciais/${encodeURIComponent(String(item.id))}`, 'DELETE');
          notificar('Aparelho removido da biometria.');
          await carregarCredenciais();
        } catch (err) {
          notificar(err.message || 'Não foi possível remover o aparelho.', 'error');
          btnRemover.disabled = false;
        }
      });

      listaEl.appendChild(linha);
    });
  }

  async function carregarCredenciais() {
    const els = garantirElementos();
    if (!els) return;
    try {
      const lista = await apiBio('/api/webauthn/credenciais', 'GET');
      renderLista(els.lista, lista);
    } catch (err) {
      renderLista(els.lista, []);
    }
  }

  async function verificarSessaoPorSenha(btn) {
    let amr = lerAmrDoToken();
    try {
      const me = await apiBio('/api/auth/me', 'GET');
      if (me && me.amr) amr = me.amr;
    } catch {
      // auth-guard trata sessão inválida
    }
    if (amr && amr !== 'pwd') {
      if (btn) btn.disabled = true;
      notificar(MSG_EXIGE_SENHA, 'error');
      return false;
    }
    return true;
  }

  async function cadastrarBiometria() {
    const btn = document.getElementById('btnRegisterBiometric');
    if (!window.isSecureContext) {
      notificar('A biometria exige acesso por http://localhost:3000 ou HTTPS.', 'error');
      return;
    }
    if (!window.PublicKeyCredential || !navigator.credentials || typeof navigator.credentials.create !== 'function') {
      notificar(MSG_NAVEGADOR_ANTIGO, 'error');
      return;
    }

    const campoSenha = document.getElementById('biometriaSenha');
    const senha = campoSenha ? campoSenha.value : '';
    if (!senha) {
      notificar('Digite sua senha para cadastrar a biometria.', 'error');
      if (campoSenha) campoSenha.focus();
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Aguardando leitura biométrica...';
    }

    let manterDesabilitado = false;
    try {
      const options = await apiBio('/api/webauthn/register-options', 'POST', { password: senha });

      const cred = await navigator.credentials.create({
        publicKey: {
          challenge: b64uToBuf(options.challenge),
          rp: options.rp,
          user: {
            id: b64uToBuf(options.user.id),
            name: options.user.name,
            displayName: options.user.displayName
          },
          pubKeyCredParams: options.pubKeyCredParams,
          timeout: options.timeout || 60000,
          attestation: options.attestation || 'none',
          authenticatorSelection: options.authenticatorSelection,
          excludeCredentials: (options.excludeCredentials || []).map(c => ({
            type: c.type || 'public-key',
            id: b64uToBuf(c.id)
          }))
        }
      });

      const resp = cred && cred.response;
      if (
        !resp ||
        typeof resp.getPublicKey !== 'function' ||
        typeof resp.getAuthenticatorData !== 'function' ||
        typeof resp.getPublicKeyAlgorithm !== 'function'
      ) {
        notificar(MSG_NAVEGADOR_ANTIGO, 'error');
        return;
      }

      const publicKeyBuf = resp.getPublicKey();
      const authDataBuf = resp.getAuthenticatorData();
      const alg = resp.getPublicKeyAlgorithm();
      if (!publicKeyBuf || !authDataBuf) {
        notificar(MSG_NAVEGADOR_ANTIGO, 'error');
        return;
      }

      const result = await apiBio('/api/webauthn/register-verify', 'POST', {
        password: senha,
        id: cred.id,
        rawId: bufToB64u(cred.rawId),
        clientDataJSON: bufToB64u(resp.clientDataJSON),
        authenticatorData: bufToB64u(authDataBuf),
        publicKey: bufToB64u(publicKeyBuf),
        publicKeyAlgorithm: alg
      });

      notificar(result.message || 'Biometria ativada neste aparelho com sucesso!');
      await carregarCredenciais();
    } catch (err) {
      let texto;
      if (err && err.status === 403) {
        texto = MSG_EXIGE_SENHA;
        manterDesabilitado = true;
      } else if (err && err.name === 'NotAllowedError') {
        texto = 'Leitura biométrica cancelada ou tempo esgotado.';
      } else if (err && err.name === 'InvalidStateError') {
        texto = 'Este aparelho já está cadastrado para sua conta.';
      } else {
        texto = (err && err.message) || 'Não foi possível confirmar a biometria.';
      }
      notificar(texto, 'error');
    } finally {
      if (campoSenha) campoSenha.value = '';
      if (btn) {
        btn.disabled = manterDesabilitado;
        btn.textContent = 'Cadastrar biometria neste aparelho';
      }
    }
  }

  function initAlunoBiometria() {
    let manterDesabilitado = false;
    try { localStorage.removeItem('fit_biometric_cred_id'); } catch (_) {}
    const els = garantirElementos();
    if (!els) return;

    els.btn.addEventListener('click', cadastrarBiometria);
    verificarSessaoPorSenha(els.btn);
    carregarCredenciais();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initAlunoBiometria);
    } else {
      initAlunoBiometria();
    }
  }
})();
