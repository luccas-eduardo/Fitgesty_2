/* ==========================================================================
   FitGesty — admin.js (Consolidado: Planos com Dias, Vencimentos, Equipamentos e Gráficos)
   ========================================================================== */

// Sessão isolada por aba (sessionStorage, ver session.js). O guard (auth-guard.js) revalida no servidor
// antes de revelar a página; aqui só evitamos disparar chamadas sem sessão.
const role = FG.session.role();
const token = FG.session.token();

if (!token || (role !== 'admin' && role !== 'superadmin')) {
  window.location.href = '/login.html';
}

const escapeHtml = (val = '') =>
  String(val).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const formatBRL = (val) =>
  Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const setTxt = (id, val) => {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
};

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

async function reqAdmin(url, method = 'GET', body = null) {
  // FG.apiFetch injeta o Bearer da aba (sessionStorage).
  const res = await FG.apiFetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : null
  });

  // Só 401 significa sessão inválida/expirada. 403 é "sem permissão para este recurso" e não deve deslogar.
  if (res.status === 401) {
    logout();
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

// Logout real: revoga o token no servidor (POST /api/logout), limpa sessionStorage e as chaves legadas do localStorage.
function logout() {
  return FG.logout('/login.html');
}

function switchView(viewId) {
  document.querySelectorAll('.view-panel').forEach(p => p.classList.remove('active'));
  const target = document.getElementById(viewId);
  if (target) target.classList.add('active');

  document.querySelectorAll('.fg-nav-item').forEach(btn => {
    const isTarget = btn.getAttribute('data-view') === viewId;
    btn.classList.toggle('active', isTarget);
    if (isTarget) {
      const crumb = document.getElementById('topbarCrumb');
      if (crumb) crumb.textContent = btn.getAttribute('data-crumb') || 'Visão geral';
    }
  });

  document.getElementById('appSidebar')?.classList.remove('open');
  if (typeof syncCatracaAutoRefresh === 'function') syncCatracaAutoRefresh(viewId);
}

// ── BUSCA RÁPIDA NOS RECURSOS DA SIDEBAR + ATALHO CTRL+K / ⌘K ───────────────
const RECURSOS_SIDEBAR = [
  { view: 'view-painel', titulo: 'Visão geral', desc: 'Resumo, métricas e movimento da semana', keywords: 'inicio home painel resumo kpi movimento' },
  { view: 'view-alunos', titulo: 'Alunos', desc: 'Matrículas, planos e cadastro de alunos', keywords: 'matriculas alunos cadastro planos pcd' },
  { view: 'view-vencimentos', titulo: 'Vencimentos', desc: 'Planos vencidos e prestes a vencer', keywords: 'vencimentos planos expirados renovar prazo dias' },
  { view: 'view-equipamentos', titulo: 'Equipamentos e salas', desc: 'Inventário de aparelhos e espaços', keywords: 'equipamentos salas aparelhos inventario manutencao' },
  { view: 'view-pagamentos', titulo: 'Financeiro', desc: 'Planos, duração em dias e despesas do mês', keywords: 'financeiro planos mensalidades despesas contas' },
  { view: 'view-resultados', titulo: 'Resultados', desc: 'Gráfico de receitas, despesas e DRE', keywords: 'resultados dre lucro receita grafico margem' },
  { view: 'view-leads', titulo: 'Alunos interessados', desc: 'Pessoas interessadas em treinar na sua academia', keywords: 'leads alunos interessados captacao contatos whatsapp' },
  { view: 'view-catraca', titulo: 'Controle de acesso', desc: 'Entradas, saídas e presença em tempo real', keywords: 'catraca acesso biometria entrada saida frequencia' },
  { view: 'view-avisos', titulo: 'Avisos', desc: 'Mural de comunicados para alunos e equipe', keywords: 'avisos comunicados mural notificacoes' }
];

function normalizarTextoBusca(str = '') {
  return String(str).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function obterDropdownBusca() {
  const bar = document.querySelector('.fg-search-bar');
  if (!bar) return null;
  let dd = document.getElementById('globalSearchDropdown');
  if (!dd) {
    dd = document.createElement('div');
    dd.id = 'globalSearchDropdown';
    dd.className = 'fg-search-dropdown';
    bar.appendChild(dd);
  }
  return dd;
}

function selecionarRecursoBusca(viewId) {
  switchView(viewId);
  const dd = document.getElementById('globalSearchDropdown');
  const inp = document.getElementById('globalSearchInput');
  if (dd) dd.classList.remove('open');
  if (inp) inp.value = '';
}

function handleGlobalSearch(q) {
  const dd = obterDropdownBusca();
  if (!dd) return;

  const termo = normalizarTextoBusca(q).trim();
  if (!termo) {
    dd.classList.remove('open');
    dd.innerHTML = '';
    return;
  }

  const encontrados = RECURSOS_SIDEBAR.filter(item =>
    normalizarTextoBusca(`${item.titulo} ${item.desc} ${item.keywords}`).includes(termo)
  );

  dd.innerHTML = encontrados.length === 0
    ? `<div class="fg-u-17">Nenhum recurso encontrado para "${escapeHtml(q)}".</div>`
    : encontrados.map((item, idx) => `
        <button type="button" class="fg-search-item ${idx === 0 ? 'active' : ''}" data-view="${item.view}" data-acao="selecionarRecursoBusca" data-arg="${escapeHtml(item.view)}">
          <div>
            <div class="fg-u-18">${escapeHtml(item.titulo)}</div>
            <div class="fg-u-09">${escapeHtml(item.desc)}</div>
          </div>
          <span class="fg-u-19">Abrir →</span>
        </button>
      `).join('');

  dd.classList.add('open');
}

// ── ESTADO GLOBAL ───────────────────────────────────────────────────────────
const PLANOS_ADMIN_KEY = () => `fitgesty_admin_planos_${FG.session.get('fit_academy_id') || 'default'}`;
const VENCIMENTOS_ALUNOS_KEY = () => `fitgesty_alunos_venc_${FG.session.get('fit_academy_id') || 'default'}`;

let stateMembers = [];
let stateEquipamentos = [];
let stateLeads = [];
let stateDespesas = [];
let statePlanos = [
  { id: 'mensal', nome: 'Mensal', preco: 120, dias: 30 },
  { id: 'estudante', nome: 'Estudante', preco: 90, dias: 30 },
  { id: 'premium', nome: 'Premium Inclusivo', preco: 180, dias: 30 }
];

// ── CARREGAMENTO DO RESTANTE DO PAINEL ──────────────────────────────────────
// O painel foi dividido em módulos (< 700 linhas cada). Scripts inseridos com async=false executam
// NA ORDEM, mas não atrasam DOMContentLoaded; cada módulo verifica document.readyState ao iniciar.
['admin-alunos.js', 'admin-aluno-editar.js', 'admin-recursos.js', 'admin-painel.js', 'admin-leads.js', 'admin-inicio.js'].forEach((src) => {
  const el = document.createElement('script');
  el.src = src;
  el.async = false;
  document.head.appendChild(el);
});

// Ações da interface: delegação FGAcoes (sem handlers inline).
(typeof FGAcoes !== 'undefined') && FGAcoes.registrar({ selecionarRecursoBusca: (el) => selecionarRecursoBusca(el.dataset.arg) });
