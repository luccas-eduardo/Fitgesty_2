/* ==========================================================================
   FitGesty — aluno.js (100% alinhado com server.js V3.0)
   - Balões individuais por exercício (+100 XP por exercício concluído)
   - 10.000 XP para subir de nível
   - Finalizar treino salva no Supabase (/api/aluno/treinos), atualiza métricas e dá baixa silenciosa
   ========================================================================== */

// Sessão isolada por aba (sessionStorage, ver session.js). O auth-guard revalida no servidor antes de revelar a página.
const alunoRole = FG.session.role();
if (alunoRole !== 'aluno') {
  window.location.href = '/login.html';
}

const XP_POR_EXERCICIO = 100;
const XP_POR_NIVEL = 10000;

const escapeHtml = (val = '') =>
  String(val).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function showToast(message, type = 'success') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'fg-toast-container';
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  const isError = type === 'error';
  toast.setAttribute('role', 'alert');
  toast.className = `fg-toast ${isError ? 'fg-toast-error' : 'fg-toast-success'}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 4200);
}

async function reqAluno(url, method = 'GET', body = null) {
  // FG.apiFetch injeta o Bearer da aba (sessionStorage).
  const res = await FG.apiFetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : null
  });
  if (res.status === 401) {
    FG.logout('/login.html');
    throw new Error('Sessão expirada.');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }

  if (!res.ok) {
    throw new Error((data && typeof data === 'object' && data.error) || `Erro HTTP ${res.status}`);
  }
  return data;
}

// ── FICHAS A, B, C, D (CADA EXERCÍCIO É UM BALÃO CLICÁVEL) ──────────────────
const FICHAS_PADRAO = {
  A: {
    grupo: 'Peito e Tríceps',
    minutos: 45,
    exercicios: [
      { id: 'a1', nome: 'Supino reto', series: '4x10', concluido: false },
      { id: 'a2', nome: 'Supino inclinado com halteres', series: '3x12', concluido: false },
      { id: 'a3', nome: 'Crucifixo máquina', series: '3x12', concluido: false },
      { id: 'a4', nome: 'Tríceps corda', series: '4x12', concluido: false },
      { id: 'a5', nome: 'Tríceps testa', series: '3x10', concluido: false }
    ]
  },
  B: {
    grupo: 'Costas e Bíceps',
    minutos: 45,
    exercicios: [
      { id: 'b1', nome: 'Puxada frontal', series: '4x10', concluido: false },
      { id: 'b2', nome: 'Remada baixa', series: '3x12', concluido: false },
      { id: 'b3', nome: 'Remada unilateral', series: '3x10', concluido: false },
      { id: 'b4', nome: 'Rosca direta', series: '4x12', concluido: false },
      { id: 'b5', nome: 'Rosca martelo', series: '3x12', concluido: false }
    ]
  },
  C: {
    grupo: 'Pernas Completo',
    minutos: 55,
    exercicios: [
      { id: 'c1', nome: 'Agachamento livre', series: '4x10', concluido: false },
      { id: 'c2', nome: 'Leg press 45°', series: '4x12', concluido: false },
      { id: 'c3', nome: 'Cadeira extensora', series: '3x15', concluido: false },
      { id: 'c4', nome: 'Mesa flexora', series: '3x12', concluido: false },
      { id: 'c5', nome: 'Panturrilha em pé', series: '4x15', concluido: false }
    ]
  },
  D: {
    grupo: 'Ombros, Abdômen e Cardio',
    minutos: 40,
    exercicios: [
      { id: 'd1', nome: 'Desenvolvimento com halteres', series: '4x10', concluido: false },
      { id: 'd2', nome: 'Elevação lateral', series: '4x12', concluido: false },
      { id: 'd3', nome: 'Elevação frontal', series: '3x12', concluido: false },
      { id: 'd4', nome: 'Prancha isométrica', series: '3x45s', concluido: false },
      { id: 'd5', nome: 'Esteira moderada', series: '15 min', concluido: false }
    ]
  }
};

let alunoUserId = FG.session.get('fit_user_id') || 'default';
let fichaAtual = 'A';
let fichasSalvas = JSON.parse(JSON.stringify(FICHAS_PADRAO));
let emEdicaoFicha = false;
let xpBaseServidor = 0;

function chaveStorageFichas() {
  return `fitgesty_fichas_v2_${alunoUserId}`;
}

function chaveStorageXpLocal() {
  return `fitgesty_xp_exercicios_${alunoUserId}`;
}

let xpExerciciosSessao = 0;

function limparChavesLegadasAluno() {
  try {
    [
      chaveStorageFichas(),
      `${chaveStorageFichas()}_ativa`,
      chaveStorageXpLocal()
    ].forEach((k) => {
      try { localStorage.removeItem(k); } catch (_) {}
    });
  } catch (_) {}
}

function getXpExerciciosLocal() {
  try {
    const ss = window.sessionStorage ? window.sessionStorage.getItem(chaveStorageXpLocal()) : null;
    if (ss !== null) xpExerciciosSessao = Math.max(0, Number(ss) || 0);
  } catch (_) {}
  return xpExerciciosSessao;
}

function setXpExerciciosLocal(val) {
  xpExerciciosSessao = Math.max(0, Number(val) || 0);
  try {
    if (window.sessionStorage) window.sessionStorage.setItem(chaveStorageXpLocal(), String(xpExerciciosSessao));
  } catch (_) {}
  atualizarBarraXpENivel();
}

function atualizarBarraXpENivel() {
  const xpTotal = xpBaseServidor + getXpExerciciosLocal();
  const nivel = Math.floor(xpTotal / XP_POR_NIVEL) + 1;
  const xpNoNivelAtual = xpTotal % XP_POR_NIVEL;
  const faltam = XP_POR_NIVEL - xpNoNivelAtual;
  const pct = Math.min(100, Math.round((xpNoNivelAtual / XP_POR_NIVEL) * 100));

  const tierEl = document.getElementById('alunoTierBanner');
  const subEl = document.getElementById('alunoXpBannerText');
  const fillEl = document.getElementById('alunoXpFill');

  if (tierEl) {
    tierEl.textContent = `Nível ${nivel} • ${xpTotal.toLocaleString('pt-BR')} / ${(nivel * XP_POR_NIVEL).toLocaleString('pt-BR')} XP`;
  }
  if (subEl) {
    subEl.textContent = `Faltam ${faltam.toLocaleString('pt-BR')} XP para alcançar o Nível ${nivel + 1}.`;
  }
  if (fillEl) {
    fillEl.style.width = `${Math.max(2, pct)}%`;
  }
}

function carregarFichasSalvas() {
  limparChavesLegadasAluno();
  try {
    const ss = window.sessionStorage;
    const raw = ss ? ss.getItem(chaveStorageFichas()) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      for (const letra of ['A', 'B', 'C', 'D']) {
        if (parsed[letra]) {
          fichasSalvas[letra] = {
            grupo: parsed[letra].grupo || FICHAS_PADRAO[letra].grupo,
            minutos: Number(parsed[letra].minutos || FICHAS_PADRAO[letra].minutos),
            exercicios: Array.isArray(parsed[letra].exercicios)
              ? parsed[letra].exercicios
              : JSON.parse(JSON.stringify(FICHAS_PADRAO[letra].exercicios))
          };
        }
      }
    }
    const ultima = ss ? ss.getItem(`${chaveStorageFichas()}_ativa`) : null;
    if (ultima && ['A', 'B', 'C', 'D'].includes(ultima)) {
      fichaAtual = ultima;
    }
  } catch {
    fichasSalvas = JSON.parse(JSON.stringify(FICHAS_PADRAO));
  }
  renderFichaSelecionada();
}

function salvarFichasNoStorage(sincronizarServidor = true) {
  try {
    const ss = window.sessionStorage;
    if (ss) {
      ss.setItem(chaveStorageFichas(), JSON.stringify(fichasSalvas));
      ss.setItem(`${chaveStorageFichas()}_ativa`, fichaAtual);
    }
  } catch (_) {}
  if (sincronizarServidor) {
    reqAluno('/api/aluno/fichas', 'PUT', { fichas: fichasSalvas, ativa: fichaAtual }).catch(() => {});
  }
}

function selecionarFichaTreino(letra) {
  if (!['A', 'B', 'C', 'D'].includes(letra)) return;
  fichaAtual = letra;
  salvarFichasNoStorage(true);
  alternarModoEdicaoFicha(false);
  renderFichaSelecionada();
}

function alternarConcluirExercicio(idx) {
  const ficha = fichasSalvas[fichaAtual];
  if (!ficha || !ficha.exercicios[idx]) return;

  const ex = ficha.exercicios[idx];
  ex.concluido = !ex.concluido;
  salvarFichasNoStorage();

  const xpAtual = getXpExerciciosLocal();
  if (ex.concluido) {
    setXpExerciciosLocal(xpAtual + XP_POR_EXERCICIO);
    showToast(`${ex.nome} concluído! +${XP_POR_EXERCICIO} XP`);
  } else {
    setXpExerciciosLocal(Math.max(0, xpAtual - XP_POR_EXERCICIO));
  }

  renderFichaSelecionada();
}

function renderFichaSelecionada() {
  document.querySelectorAll('.fg-ficha-tab').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-ficha') === fichaAtual);
  });

  const f = fichasSalvas[fichaAtual] || FICHAS_PADRAO[fichaAtual];
  const tit = document.getElementById('fichaTituloDisplay');
  const dur = document.getElementById('fichaDuracaoDisplay');
  const prog = document.getElementById('fichaProgressoDisplay');
  const container = document.getElementById('fichaExerciciosBubbles');

  const concluidos = f.exercicios.filter(e => e.concluido).length;
  const total = f.exercicios.length;

  if (tit) tit.textContent = `Treino ${fichaAtual} — ${f.grupo}`;
  if (dur) dur.textContent = `${f.minutos} min`;
  if (prog) prog.textContent = `${concluidos}/${total} concluídos`;

  if (container) {
    container.innerHTML = f.exercicios.length === 0
      ? '<p class="fg-u-20">Nenhum exercício nesta ficha. Clique em "Editar treino" para adicionar.</p>'
      : f.exercicios.map((ex, idx) => `
          <div class="fg-ex-bubble ${ex.concluido ? 'done' : ''}" role="checkbox" aria-checked="${ex.concluido}" tabindex="0" data-acao="alternarConcluirExercicio" data-arg="${idx}" data-acao-tecla="alternarConcluirExercicio">
            <div class="fg-u-21">
              <span class="fg-ex-check">
                <svg class="fg-svg-sm" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
              </span>
              <div class="fg-u-22">
                <div class="fg-u-23 fg-ex-name">${escapeHtml(ex.nome)}</div>
                <div class="fg-u-24">${escapeHtml(ex.series)}</div>
              </div>
            </div>
            <span class="fg-badge ${ex.concluido ? 'green' : 'blue'}">${ex.concluido ? '+100 XP ganho' : '+100 XP'}</span>
          </div>
        `).join('');
  }
}

function adicionarLinhaExercicioEditor(nome = '', series = '3x12', concluido = false) {
  const wrap = document.getElementById('editorExerciciosContainer');
  if (!wrap) return;
  const row = document.createElement('div');
  row.className = 'fg-ex-edit-row';
  row.setAttribute('data-concluido', concluido ? '1' : '0');
  row.innerHTML = `
    <input type="text" class="fg-input ed-ex-nome" value="${escapeHtml(nome)}" placeholder="Nome do exercício" required>
    <input type="text" class="fg-input ed-ex-series" value="${escapeHtml(series)}" placeholder="Séries (ex: 4x10)" required>
    <button type="button" class="fg-u-25 fg-btn fg-btn-outline" data-acao="removerExercicio" title="Remover exercício">✕</button>
  `;
  wrap.appendChild(row);
}

function alternarModoEdicaoFicha(forcarEstado) {
  emEdicaoFicha = typeof forcarEstado === 'boolean' ? forcarEstado : !emEdicaoFicha;
  const viewBox = document.getElementById('fichaViewBox');
  const formEdit = document.getElementById('formEditarFicha');
  const btnEdit = document.getElementById('btnToggleEditarFicha');

  if (viewBox) viewBox.style.display = emEdicaoFicha ? 'none' : 'block';
  if (formEdit) formEdit.style.display = emEdicaoFicha ? 'block' : 'none';
  if (btnEdit) btnEdit.style.display = emEdicaoFicha ? 'none' : 'inline-flex';

  if (emEdicaoFicha) {
    const f = fichasSalvas[fichaAtual] || FICHAS_PADRAO[fichaAtual];
    document.getElementById('fichaGrupoInput').value = f.grupo;
    document.getElementById('fichaMinutosInput').value = f.minutos;
    const wrap = document.getElementById('editorExerciciosContainer');
    wrap.innerHTML = '';
    f.exercicios.forEach(ex => adicionarLinhaExercicioEditor(ex.nome, ex.series, ex.concluido));
  }
}

document.getElementById('formEditarFicha')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const grupo = document.getElementById('fichaGrupoInput').value.trim();
  const minutos = Math.max(5, Math.min(300, Number(document.getElementById('fichaMinutosInput').value) || 45));

  const novosExercicios = [];
  document.querySelectorAll('#editorExerciciosContainer .fg-ex-edit-row').forEach((row, idx) => {
    const nome = row.querySelector('.ed-ex-nome')?.value.trim();
    const series = row.querySelector('.ed-ex-series')?.value.trim() || '3x12';
    const concluido = row.getAttribute('data-concluido') === '1';
    if (nome) {
      novosExercicios.push({ id: `${fichaAtual}_${idx}_${Date.now()}`, nome, series, concluido });
    }
  });

  if (novosExercicios.length === 0) {
    return showToast('Adicione pelo menos 1 exercício na ficha.', 'error');
  }

  fichasSalvas[fichaAtual] = { grupo, minutos, exercicios: novosExercicios };
  salvarFichasNoStorage();
  alternarModoEdicaoFicha(false);
  renderFichaSelecionada();
  showToast(`Treino ${fichaAtual} atualizado e salvo.`);
});

// ── FINALIZAR TREINO (POST /api/aluno/treinos -> ATUALIZA RESUMO + BAIXA) ────
async function enviarFinalizarTreino(minutosTreino) {
  const btn = document.getElementById('btnFinalizarTreino');
  const boxManual = document.getElementById('boxDuracaoManual');
  const f = fichasSalvas[fichaAtual] || FICHAS_PADRAO[fichaAtual];
  const concluidosLista = f.exercicios.filter(e => e.concluido);
  // Só o que foi marcado como concluído vale XP; nenhum marcado = lista vazia.
  const exerciciosParaEnviar = concluidosLista.map(e => ({ nome: e.nome, series: e.series }));

  const tituloTreino = `Treino ${fichaAtual} — ${f.grupo}`;
  const mins = Math.max(1, Math.min(300, Math.round(Number(minutosTreino) || 1)));

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Finalizando treino...';
  }

  try {
    const resp = await reqAluno('/api/aluno/treinos', 'POST', {
      tipo: tituloTreino,
      minutos: mins,
      exercicios: exerciciosParaEnviar,
      finalizarSaida: true
    });

    if (boxManual) boxManual.hidden = true;
    if (window.FGAlunoTreino && typeof window.FGAlunoTreino.limparCronometro === 'function') {
      window.FGAlunoTreino.limparCronometro();
    }

    f.exercicios.forEach(e => { e.concluido = false; });
    setXpExerciciosLocal(0);
    salvarFichasNoStorage(true);
    renderFichaSelecionada();

    if (resp && resp.resumo) {
      aplicarResumoNaTela(resp.resumo);
      renderPresencaHoje(resp.resumo.presenca);
    } else {
      await carregarDadosAluno();
    }

    showToast(`Treino ${fichaAtual} finalizado! +${mins} min registrados.`);
  } catch (err) {
    showToast(err.message || 'Não foi possível finalizar o treino.', 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Finalizar treino';
    }
  }
}

document.getElementById('btnFinalizarTreino')?.addEventListener('click', async () => {
  const minCron = window.FGAlunoTreino && typeof window.FGAlunoTreino.obterMinutosCronometro === 'function'
    ? window.FGAlunoTreino.obterMinutosCronometro()
    : null;
  if (minCron !== null) {
    await enviarFinalizarTreino(minCron);
    return;
  }
  const f = fichasSalvas[fichaAtual] || FICHAS_PADRAO[fichaAtual];
  const boxManual = document.getElementById('boxDuracaoManual');
  const inp = document.getElementById('finalizarMinutosInput');
  if (boxManual && inp) {
    inp.value = String(Math.max(1, Number(f.minutos || 45)));
    boxManual.hidden = false;
    inp.focus();
  } else {
    await enviarFinalizarTreino(Number(f.minutos || 45));
  }
});

document.getElementById('btnConfirmarFinalizarManual')?.addEventListener('click', async () => {
  const inp = document.getElementById('finalizarMinutosInput');
  await enviarFinalizarTreino(Number(inp?.value || 45));
});

document.getElementById('btnCancelarFinalizarManual')?.addEventListener('click', () => {
  const boxManual = document.getElementById('boxDuracaoManual');
  if (boxManual) boxManual.hidden = true;
});

// ── RENDERIZAÇÃO DAS MÉTRICAS DO RESUMO (/api/aluno/resumo) ─────────────────
function aplicarResumoNaTela(resumo = {}) {
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

  xpBaseServidor = Number(resumo.xp || 0);
  atualizarBarraXpENivel();

  const minutosHoje = Number(resumo.minutosHoje ?? 0);
  const metaMinutos = Number(resumo.metaMinutos ?? 30);
  const streak = Number(resumo.streak ?? 0);
  const totalTreinos = Number(resumo.totalTreinos ?? 0);
  const totalPresencas = Number(resumo.totalPresencas ?? 0);
  const treinosHoje = Array.isArray(resumo.treinosHoje) ? resumo.treinosHoje : [];

  setTxt('alunoMinutosHoje', `${minutosHoje} min`);
  setTxt('alunoMetaMinutosSub', `Tempo dos treinos finalizados hoje · meta ${metaMinutos} min`);
  setTxt('alunoStreak', `${streak} ${streak === 1 ? 'dia' : 'dias'}`);
  setTxt('alunoTotalTreinos', totalTreinos);
  setTxt('alunoTotalPresencas', totalPresencas);

  if (window.FGAlunoTreino && typeof window.FGAlunoTreino.renderFrequencia === 'function') {
    window.FGAlunoTreino.renderFrequencia(resumo.diasAtivos || [], streak);
  }
}

async function carregarDadosAluno() {
  const nome = FG.session.get('fit_user_name') || 'Aluno';
  const primeiroNome = nome.split(' ')[0];
  const academyName = FG.session.get('fit_academy_name') || 'Academia FitGesty';

  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt('alunoAcademyName', academyName);
  setTxt('alunoHeaderName', nome);
  setTxt('alunoAvatarInitial', primeiroNome.charAt(0).toUpperCase());
  setTxt('alunoWelcomeTitle', `Olá, ${primeiroNome}!`);

  try {
    const [resumo, avisos, fichasSrv] = await Promise.all([
      reqAluno('/api/aluno/resumo'),
      reqAluno('/api/announcements').catch(() => []),
      reqAluno('/api/aluno/fichas').catch(() => null)
    ]);

    if (fichasSrv && fichasSrv.fichas) {
      for (const letra of ['A', 'B', 'C', 'D']) {
        if (fichasSrv.fichas[letra]) {
          fichasSalvas[letra] = {
            grupo: fichasSrv.fichas[letra].grupo || FICHAS_PADRAO[letra].grupo,
            minutos: Number(fichasSrv.fichas[letra].minutos || FICHAS_PADRAO[letra].minutos),
            exercicios: Array.isArray(fichasSrv.fichas[letra].exercicios)
              ? fichasSrv.fichas[letra].exercicios
              : JSON.parse(JSON.stringify(FICHAS_PADRAO[letra].exercicios))
          };
        }
      }
      if (fichasSrv.ativa && ['A', 'B', 'C', 'D'].includes(fichasSrv.ativa)) {
        fichaAtual = fichasSrv.ativa;
      }
      salvarFichasNoStorage(false);
      renderFichaSelecionada();
    }

    aplicarResumoNaTela(resumo);
    renderPresencaHoje(resumo && resumo.presenca);
    renderHojeAluno();
    if (window.FGAlunoPerfil && typeof window.FGAlunoPerfil.carregar === 'function') {
      window.FGAlunoPerfil.carregar();
    }

    const listaAvisosData = Array.isArray(avisos) ? avisos : [];
    const resumoAvisos = document.getElementById('alunoAvisosResumo');
    if (resumoAvisos) {
      resumoAvisos.innerHTML = listaAvisosData.length === 0
        ? '<p class="fg-u-28">Nenhum comunicado recente.</p>'
        : listaAvisosData.slice(0, 1).map(a => `
            <div class="fg-u-29">
              <div class="fg-u-30">${escapeHtml(a.title)}</div>
              <div class="fg-u-31">${escapeHtml(a.message)}</div>
            </div>
          `).join('');
    }

    const listaAvisos = document.getElementById('listaAvisosCompletos');
    if (listaAvisos) {
      listaAvisos.innerHTML = listaAvisosData.length === 0
        ? '<article class="fg-card"><p class="fg-u-32">Nenhum aviso publicado pela academia.</p></article>'
        : listaAvisosData.map(a => `
            <article class="fg-card">
              <div class="fg-u-33">
                <h3 class="fg-card-title">${escapeHtml(a.title)}</h3>
                <span class="fg-badge blue">${escapeHtml(a.audience || 'Todos')}</span>
              </div>
              <p class="fg-u-34">${escapeHtml(a.message)}</p>
            </article>
          `).join('');
    }
  } catch (err) {
    console.error('Erro ao carregar resumo do aluno:', err);
  }
}

window.onload = () => {
  carregarFichasSalvas();
  carregarDadosAluno();
};

// ── ONDA 6: navegação do aluno (delegação de eventos, sem handlers inline) ──
document.addEventListener('click', (ev) => {
  const alvo = ev.target && ev.target.closest ? ev.target : null;
  if (!alvo) return;
  const nav = alvo.closest('[data-view], [data-go]');
  if (nav) {
    const destino = nav.getAttribute('data-view') || nav.getAttribute('data-go');
    if (destino && typeof window.switchAlunoView === 'function') window.switchAlunoView(destino);
    return;
  }
  const ficha = alvo.closest('[data-ficha]');
  if (ficha) { selecionarFichaTreino(ficha.getAttribute('data-ficha')); return; }
  if (alvo.closest('#btnMenuMobile')) { document.getElementById('appSidebar')?.classList.toggle('open'); return; }
  if (alvo.closest('#btnLogoutAluno, #btnLogoutPerfil')) { if (typeof window.logoutAluno === 'function') window.logoutAluno(); return; }
  if (alvo.closest('#btnToggleEditarFicha')) { alternarModoEdicaoFicha(); return; }
  if (alvo.closest('#btnCancelarEdicaoFicha')) { alternarModoEdicaoFicha(false); return; }
  if (alvo.closest('#btnAdicionarExercicio')) { adicionarLinhaExercicioEditor(); }
});

// ── ONDA 6: tela Hoje ────────────────────────────────────────────────────────
function criarElementoAluno(tag, texto, classe) {
  const el = document.createElement(tag);
  if (texto !== undefined && texto !== null) el.textContent = String(texto);
  if (classe) el.className = classe;
  return el;
}

function dataHojeLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function renderPresencaHoje(presenca) {
  const textoEl = document.getElementById('hojePresencaTexto');
  const btnIn = document.getElementById('btnCheckinAluno');
  const btnOut = document.getElementById('btnCheckoutAluno');
  const ativo = Boolean(presenca && presenca.presente);
  window.__fgPresencaAtiva = ativo;
  if (textoEl) {
    if (ativo && presenca.desde) {
      const hora = new Date(presenca.desde).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      textoEl.textContent = `Você está na academia desde ${hora}`;
    } else if (ativo) {
      textoEl.textContent = 'Você está na academia agora.';
    } else {
      textoEl.textContent = 'Registre sua chegada para contar presença na unidade.';
    }
  }
  if (btnIn) btnIn.hidden = ativo;
  if (btnOut) btnOut.hidden = !ativo;
}

async function registrarPassagemApp(tipo) {
  const btnIn = document.getElementById('btnCheckinAluno');
  const btnOut = document.getElementById('btnCheckoutAluno');
  if (btnIn) btnIn.disabled = true;
  if (btnOut) btnOut.disabled = true;
  try {
    const resp = await reqAluno('/api/catraca/passagem', 'POST', { tipo });
    showToast(resp.mensagem || (tipo === 'ENTRADA' ? 'Entrada registrada!' : 'Saída registrada!'));
    await carregarDadosAluno();
    return resp;
  } catch (err) {
    showToast(err.message || 'Não foi possível registrar na catraca.', 'error');
    return null;
  } finally {
    if (btnIn) btnIn.disabled = false;
    if (btnOut) btnOut.disabled = false;
  }
}

document.getElementById('btnCheckinAluno')?.addEventListener('click', () => registrarPassagemApp('ENTRADA'));
document.getElementById('btnCheckoutAluno')?.addEventListener('click', () => registrarPassagemApp('SAIDA'));

function renderHojeAluno() {
  const f = fichasSalvas[fichaAtual] || FICHAS_PADRAO[fichaAtual];
  const titulo = document.getElementById('hojeFichaTitulo');
  if (titulo) titulo.textContent = `Treino ${fichaAtual} — ${f.grupo}`;
  const info = document.getElementById('hojeFichaInfo');
  if (info) info.textContent = `${f.exercicios.length} exercícios • ${f.minutos} min`;
}

// Ações da interface: delegação FGAcoes (sem handlers inline).
(typeof FGAcoes !== 'undefined') && FGAcoes.registrar({ alternarConcluirExercicio: (el) => alternarConcluirExercicio(Number(el.dataset.arg)), removerExercicio: (el) => el.parentElement.remove() });
