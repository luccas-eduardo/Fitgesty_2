/* FitGesty — admin-painel.js (Leads, heatmap de movimento, catraca, avisos e carregamento inicial).
   Faz parte do painel admin: carregar depois de admin-core.js (escopo global compartilhado). */

// ── 5. LEADS, MOVIMENTO DA SEMANA (HEATMAP), CATRACA E AVISOS ───────────────
function renderTabelaLeads() {
  if (window.FGAdminCaptacao && typeof window.FGAdminCaptacao.render === 'function') {
    window.FGAdminCaptacao.render();
  }
}

function renderHeatmapMovimento(stats = {}, historico = []) {
  const container = document.getElementById('heatmapGridContainer');
  if (!container) return;

  const dias = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const faixas = ['06h', '08h', '10h', '12h', '14h', '16h', '18h', '20h', '22h'];
  const grid = stats.grid && Object.keys(stats.grid).length ? { ...stats.grid } : {};

  if (!Object.keys(grid).length && Array.isArray(historico)) {
    historico.forEach(h => {
      if (h.tipo && h.tipo !== 'ENTRADA') return;
      const dt = h.data_hora ? new Date(h.data_hora) : null;
      if (!dt || Number.isNaN(dt.getTime())) return;
      const diaIdx = (dt.getDay() + 6) % 7;
      const hora = dt.getHours();
      const faixaIdx = Math.min(8, Math.max(0, Math.floor((hora - 6) / 2)));
      const key = `${diaIdx}-${faixaIdx}`;
      grid[key] = (grid[key] || 0) + 1;
    });
  }

  const maxCel = Math.max(1, Number(stats.maxCelula || 0), ...Object.values(grid).map(Number));

  let html = `<div class="fg-u-12">`;
  html += `<div></div>` + faixas.map(f => `<div class="fg-u-13">${f}</div>`).join('');

  dias.forEach((dia, dIdx) => {
    html += `<div class="fg-u-03">${dia}</div>`;
    faixas.forEach((faixa, fIdx) => {
      const val = Number(grid[`${dIdx}-${fIdx}`] ?? grid[`${dia}-${faixa}`] ?? 0);
      let nivel = 0;
      if (val > 0) {
        const ratio = val / maxCel;
        nivel = ratio >= 0.75 ? 3 : ratio >= 0.4 ? 2 : 1;
      }
      html += `<div title="${dia} às ${faixa}: ${val} acesso(s)" class="fg-heat-celula fg-heat-${nivel}"></div>`;
    });
  });

  html += `</div>`;
  container.innerHTML = html;
}

function renderCatraca(status = {}, stats = {}) {
  const presentes = Number(status.totalPresentes || 0);
  const historico = Array.isArray(status.historico) ? status.historico : [];
  const entradas = status.entradasHoje != null
    ? Number(status.entradasHoje)
    : historico.filter(h => h.tipo === 'ENTRADA').length;
  const saidas = status.saidasHoje != null
    ? Number(status.saidasHoje)
    : historico.filter(h => h.tipo === 'SAIDA').length;
  const totalAcessos = Number(stats.totalAcessos || entradas);

  setTxt('navBadgePresentes', presentes);
  setTxt('metric-recursos', presentes);
  setTxt('kpiPresentesSub', presentes > 0 ? `${presentes} aluno(s) treinando agora` : 'Treinando agora');
  setTxt('kpiCatracaPresentes', presentes);
  setTxt('kpiCatracaPresentesSub', presentes > 0 ? `${presentes} aluno(s) treinando agora` : 'Treinando agora');
  setTxt('kpiCatracaEntradas', entradas);
  setTxt('kpiCatracaSaidas', saidas);
  setTxt('kpiAcessosMes', totalAcessos);
  setTxt('heatmap-status-badge', `${totalAcessos} acessos`);
  setTxt('heatmapTotalFoot', `${totalAcessos} acessos registrados`);

  renderHeatmapMovimento(stats, historico);

  const tbLogs = document.getElementById('tableCatracaLogs');
  if (tbLogs) {
    tbLogs.innerHTML = historico.length === 0
      ? '<tr><td colspan="4" class="fg-u-07">Nenhuma movimentação ainda. Os check-ins biométricos da entrada aparecem aqui.</td></tr>'
      : historico.slice(0, 20).map(h => {
          const hora = h.data_hora ? new Date(h.data_hora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
          const isEntrada = h.tipo === 'ENTRADA';
          return `<tr>
            <td>${hora}</td>
            <td><strong>${escapeHtml(h.aluno_nome || 'Aluno')}</strong></td>
            <td><span class="fg-badge ${isEntrada ? 'green' : 'yellow'}">${escapeHtml(h.tipo || 'ENTRADA')}</span></td>
            <td>${isEntrada ? 'Na academia' : 'Treino finalizado'}</td>
          </tr>`;
        }).join('');
  }

  const tbAlunosCatraca = document.getElementById('tableCatracaAlunos');
  if (tbAlunosCatraca) {
    const ranking = Array.isArray(stats.rankingAlunos) ? stats.rankingAlunos : [];
    tbAlunosCatraca.innerHTML = stateMembers.length === 0
      ? '<tr><td colspan="5" class="fg-u-07">Nenhum aluno cadastrado ainda. Use “Novo aluno” para matricular o primeiro.</td></tr>'
      : stateMembers.map(m => {
          const rk = ranking.find(r => String(r.aluno_id || r.id) === String(m.id));
          const logsAluno = historico.filter(h => String(h.aluno_id) === String(m.id) && h.tipo === 'ENTRADA');
          const totalEntradas = rk ? Number(rk.total || rk.acessos || 0) : logsAluno.length;
          const ultimo = logsAluno[0]?.data_hora
            ? new Date(logsAluno[0].data_hora).toLocaleDateString('pt-BR')
            : 'Sem registro';
          return `<tr>
            <td><strong>${escapeHtml(m.name)}</strong></td>
            <td>${escapeHtml(m.plan || 'Mensal')}</td>
            <td><span class="fg-badge ${m.status === 'Ativo' ? 'green' : 'yellow'}">${escapeHtml(m.status || 'Ativo')}</span></td>
            <td>${totalEntradas}</td>
            <td>${ultimo}</td>
          </tr>`;
        }).join('');
  }
}

function renderAvisos(lista = []) {
  const tb = document.getElementById('tableAnnouncements');
  if (!tb) return;

  tb.innerHTML = lista.length === 0
    ? '<tr><td colspan="4" class="fg-u-07">Nenhum comunicado publicado. Crie um aviso para os alunos verem no portal.</td></tr>'
    : lista.map(a => `<tr>
        <td><strong>${escapeHtml(a.title)}</strong></td>
        <td><span class="fg-badge blue">${escapeHtml(a.audience || 'Todos')}</span></td>
        <td>${escapeHtml(a.message)}</td>
        <td><button type="button" class="fg-btn fg-btn-danger" data-acao="excluirAviso" data-arg="${escapeHtml(a.id)}">Excluir</button></td>
      </tr>`).join('');
}

document.getElementById('formAnn')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await reqAdmin('/api/announcements', 'POST', {
      title: document.getElementById('annTitle').value.trim(),
      audience: document.getElementById('annAudience').value,
      message: document.getElementById('annMsg').value.trim()
    });
    e.target.reset();
    showToast('Comunicado publicado!');
    await carregarTudo();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function excluirAviso(id) {
  if (!(await FGAcoes.confirmar('Excluir este comunicado? Esta ação não pode ser desfeita.'))) return;
  try {
    await reqAdmin(`/api/announcements/${encodeURIComponent(id)}`, 'DELETE');
    showToast('Aviso removido.');
    await carregarTudo();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ── CARREGAMENTO INICIAL COMPLETO ───────────────────────────────────────────
async function carregarTudo() {
  const academyName = FG.session.get('fit_academy_name') || 'Minha academia';
  setTxt('sidebarAcademyName', academyName);

  try {
    const [members, equipamentos, financeiro, despesas, catracaStatus, catracaStats, avisos] = await Promise.all([
      reqAdmin('/api/members').catch(() => []),
      reqAdmin('/api/equipamentos').catch(() => []),
      reqAdmin('/api/financeiro').catch(() => ({})),
      reqAdmin('/api/despesas').catch(() => []),
      reqAdmin('/api/catraca/status').catch(() => ({})),
      reqAdmin('/api/catraca/estatisticas').catch(() => ({})),
      reqAdmin('/api/announcements').catch(() => [])
    ]);

    stateMembers = Array.isArray(members) ? members : [];
    stateEquipamentos = Array.isArray(equipamentos) ? equipamentos : [];
    stateDespesas = Array.isArray(despesas) ? despesas : [];
    if (financeiro && Array.isArray(financeiro.planos) && financeiro.planos.length) {
      statePlanos = financeiro.planos.map(p => ({ ...p, dias: Math.max(1, Math.round(Number(p.dias) || 30)) }));
    }
    if (typeof migrarDadosLocaisDoDono === 'function') await migrarDadosLocaisDoDono(stateMembers);

    renderPlanos();
    renderTabelaAlunos();
    renderTabelaVencimentos();
    renderEquipamentos();
    renderFinanceiro(financeiro);
    renderTabelaDespesas();
    renderCatraca(catracaStatus, catracaStats);
    renderAvisos(Array.isArray(avisos) ? avisos : []);
    if (window.FGAdminCaptacao && typeof window.FGAdminCaptacao.load === 'function') {
      const cap = await window.FGAdminCaptacao.load(true);
      const planEl = document.getElementById('sidebarAcademyPlan');
      const planoCap = (cap && cap.plano) || (cap && cap.disponivel ? 'Pro' : '');
      if (planEl && planoCap) {
        planEl.textContent = `Plano ${planoCap}`;
        planEl.hidden = false;
      }
    } else {
      renderTabelaLeads();
    }
    if (typeof window.renderInicioDono === 'function') window.renderInicioDono();
  } catch (err) {
    console.error('Erro ao carregar painel do gestor:', err);
  }
}

let __fgAdminPainelIniciado = false;
function initAdminPainel() {
  if (__fgAdminPainelIniciado) return;
  __fgAdminPainelIniciado = true;

  const hoje = new Date();
  const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
  const despMesInput = document.getElementById('despMes');
  if (despMesInput && !despMesInput.value) despMesInput.value = mesAtual;

  setTxt('footerDataAtual', hoje.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' }));

  const searchInput = document.getElementById('globalSearchInput');
  if (searchInput) {
    searchInput.addEventListener('focus', () => {
      if (searchInput.value.trim()) handleGlobalSearch(searchInput.value);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const primeiro = document.querySelector('#globalSearchDropdown .fg-search-item');
        if (primeiro) selecionarRecursoBusca(primeiro.getAttribute('data-view'));
      } else if (e.key === 'Escape') {
        document.getElementById('globalSearchDropdown')?.classList.remove('open');
      }
    });
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.fg-search-bar')) {
      document.getElementById('globalSearchDropdown')?.classList.remove('open');
    }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      searchInput?.focus();
    }
  });

  carregarTudo();
  document.addEventListener('visibilitychange', () => syncCatracaAutoRefresh());
  window.addEventListener('beforeunload', () => syncCatracaAutoRefresh(''));
}

let catracaRefreshTimerId = null;
async function atualizarCatracaAgora() {
  if (document.visibilityState !== 'visible') return;
  const sec = document.getElementById('view-catraca');
  if (!sec || !sec.classList.contains('active')) return;
  try {
    const [catracaStatus, catracaStats] = await Promise.all([
      reqAdmin('/api/catraca/status').catch(() => null),
      reqAdmin('/api/catraca/estatisticas').catch(() => null)
    ]);
    if (catracaStatus) renderCatraca(catracaStatus, catracaStats || {});
  } catch (_) {}
}

function syncCatracaAutoRefresh(viewId) {
  if (catracaRefreshTimerId) {
    clearInterval(catracaRefreshTimerId);
    catracaRefreshTimerId = null;
  }
  const sec = document.getElementById('view-catraca');
  const ativa = viewId !== undefined ? viewId === 'view-catraca' : Boolean(sec && sec.classList.contains('active'));
  if (ativa && document.visibilityState === 'visible') {
    catracaRefreshTimerId = setInterval(atualizarCatracaAgora, 30000);
  }
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', initAdminPainel);
} else {
  initAdminPainel();
}

// Ações da interface: delegação FGAcoes (sem handlers inline).
(typeof FGAcoes !== 'undefined') && FGAcoes.registrar({ excluirAviso: (el) => excluirAviso(el.dataset.arg) });
