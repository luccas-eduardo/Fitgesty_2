/*
  =============================================================================
  FitGesty — Painel do funcionário (Onda 8 / Onda 10)
  Permissões do servidor para o perfil funcionário: lê alunos, tarefas, salas e
  mural da unidade; altera somente o status de tarefas; NÃO cria, NÃO exclui e
  NÃO edita cadastros de alunos nem equipamentos (isso é do dono da academia).
  =============================================================================
*/
(function () {
  'use strict';

  const el = (tag, texto, classe) => {
    const e = document.createElement(tag);
    if (texto !== undefined && texto !== null) e.textContent = String(texto);
    if (classe) e.className = classe;
    return e;
  };
  const vazio = (colunas, texto) => {
    const tr = el('tr');
    const td = el('td', texto, 'fg-tabela-vazia');
    td.colSpan = colunas;
    tr.appendChild(td);
    return tr;
  };

  async function api(url, metodo = 'GET', corpo = null) {
    const opcoes = { method: metodo, headers: {} };
    if (corpo) {
      opcoes.headers['Content-Type'] = 'application/json';
      opcoes.body = JSON.stringify(corpo);
    }
    const res = await FG.apiFetch(url, opcoes);
    const dados = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(dados.error || 'Não foi possível concluir agora. Tente novamente.');
    return dados;
  }

  function avisar(texto, tipo) {
    const p = document.getElementById('funcAviso');
    if (!p) return;
    p.textContent = texto || '';
    p.className = `fg-aviso-func${tipo === 'erro' ? ' is-erro' : ''}`;
    if (texto) setTimeout(() => { if (p.textContent === texto) p.textContent = ''; }, 4000);
  }

  // ── Navegação entre áreas ───────────────────────────────────────────────
  const NOMES = {
    'func-view-alunos': 'Alunos',
    'func-view-tarefas': 'Tarefas',
    'func-view-salas': 'Salas e equipamentos',
    'func-view-mural': 'Mural'
  };
  window.switchFuncView = function (viewId) {
    if (!NOMES[viewId]) return;
    document.querySelectorAll('.view-panel').forEach(p => p.classList.toggle('active', p.id === viewId));
    document.querySelectorAll('.fg-nav-item, .fg-bottom-item').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-view') === viewId);
    });
    const crumb = document.getElementById('funcTopCrumb');
    if (crumb) crumb.textContent = NOMES[viewId];
    document.getElementById('appSidebar')?.classList.remove('open');
  };

  document.addEventListener('click', (ev) => {
    const alvo = ev.target && ev.target.closest ? ev.target : null;
    if (!alvo) return;
    const navegar = alvo.closest('[data-view]');
    if (navegar) { window.switchFuncView(navegar.getAttribute('data-view')); return; }
    if (alvo.closest('#btnMenuMobile')) { document.getElementById('appSidebar')?.classList.toggle('open'); return; }
    if (alvo.closest('#btnLogoutFunc')) { if (typeof FG.logout === 'function') FG.logout(); return; }
    const tarefa = alvo.closest('[data-tarefa-id]');
    if (tarefa) { alternarTarefa(tarefa.getAttribute('data-tarefa-id'), tarefa.getAttribute('data-status')); }
  });

  // ── Alunos: somente visualização ────────────────────────────────────────
  function renderAlunos(lista) {
    const tbody = document.getElementById('tabAlunosFunc');
    if (!tbody) return;
    tbody.textContent = '';
    if (!lista.length) {
      tbody.appendChild(vazio(3, 'Nenhum aluno cadastrado ainda. Peça ao dono da academia para matricular o primeiro.'));
      return;
    }
    lista.forEach((m) => {
      const tr = el('tr');
      tr.appendChild(el('td', m.name || '—'));
      tr.appendChild(el('td', m.plan || '—'));
      const td = el('td');
      const status = m.status || 'Ativo';
      const badgeCls = status === 'Ativo' ? 'green' : (status === 'Pendente' ? 'yellow' : 'red');
      td.appendChild(el('span', status, `fg-badge ${badgeCls}`));
      tr.appendChild(td);
      tbody.appendChild(tr);
    });
  }

  // ── Tarefas: concluir ou reabrir ────────────────────────────────────────
  async function alternarTarefa(id, statusAtual) {
    const novo = statusAtual === 'Concluída' ? 'Pendente' : 'Concluída';
    try {
      await api(`/api/tasks/${encodeURIComponent(id)}`, 'PUT', { status: novo });
      avisar(novo === 'Concluída' ? 'Tarefa marcada como concluída.' : 'Tarefa reaberta.');
      await carregarTudo();
    } catch (err) {
      avisar(err.message, 'erro');
    }
  }

  function renderTarefas(lista) {
    const area = document.getElementById('listaTarefasFunc');
    const badge = document.getElementById('funcBadgeTarefas');
    const pendentes = lista.filter(t => t.status !== 'Concluída').length;
    if (badge) badge.textContent = String(pendentes);
    if (!area) return;
    area.textContent = '';
    if (!lista.length) {
      area.appendChild(el('p', 'Nenhuma tarefa por enquanto. Quando o dono criar uma tarefa, ela aparece aqui.', 'fg-card-sub'));
      return;
    }
    lista.forEach((t) => {
      const feita = t.status === 'Concluída';
      const linha = el('article', null, 'fg-card fg-tarefa-item');
      linha.appendChild(el('strong', t.title || 'Tarefa', feita ? 'is-feita' : null));
      const info = [];
      if (t.responsible) info.push(`Responsável: ${t.responsible}`);
      if (t.dueDate) info.push(`Prazo: ${t.dueDate}`);
      if (t.priority) info.push(`Prioridade: ${t.priority}`);
      linha.appendChild(el('p', info.join(' • ') || '—', 'fg-card-sub'));
      const botao = el('button', feita ? 'Reabrir' : 'Marcar como concluída', feita ? 'fg-btn fg-btn-outline' : 'fg-btn fg-btn-primary');
      botao.type = 'button';
      botao.setAttribute('data-tarefa-id', t.id);
      botao.setAttribute('data-status', t.status || 'Pendente');
      linha.appendChild(botao);
      area.appendChild(linha);
    });
  }

  // ── Salas e equipamentos: somente consulta ──────────────────────────────
  function renderSalas(lista) {
    const tbody = document.getElementById('tabSalasFunc');
    if (!tbody) return;
    tbody.textContent = '';
    if (!lista.length) {
      tbody.appendChild(vazio(4, 'Nenhum espaço ou equipamento cadastrado. Peça ao dono da academia para cadastrar as salas e aparelhos.'));
      return;
    }
    lista.forEach((e) => {
      const tr = el('tr');
      tr.appendChild(el('td', e.name || '—'));
      tr.appendChild(el('td', e.category || '—'));
      tr.appendChild(el('td', e.quantity ?? '—'));
      tr.appendChild(el('td', e.status || '—'));
      tbody.appendChild(tr);
    });
  }

  // ── Mural ───────────────────────────────────────────────────────────────
  function renderMural(lista) {
    const area = document.getElementById('listaMuralFunc');
    if (!area) return;
    area.textContent = '';
    if (!lista.length) {
      area.appendChild(el('p', 'Nenhum comunicado publicado. Quando o dono publicar um aviso, ele aparece aqui.', 'fg-card-sub'));
      return;
    }
    lista.forEach((a) => {
      const card = el('article', null, 'fg-card');
      card.appendChild(el('h3', a.title || 'Comunicado', 'fg-card-title'));
      card.appendChild(el('p', a.message || '', 'fg-card-sub'));
      card.appendChild(el('span', a.audience || 'Todos', 'fg-badge blue'));
      area.appendChild(card);
    });
  }

  // ── Carga ───────────────────────────────────────────────────────────────
  async function carregarTudo() {
    try {
      const [alunos, tarefas, equipamentos, mural] = await Promise.all([
        api('/api/members').catch(() => []),
        api('/api/tasks').catch(() => []),
        api('/api/equipamentos').catch(() => []),
        api('/api/announcements').catch(() => [])
      ]);
      renderAlunos(Array.isArray(alunos) ? alunos : []);
      renderTarefas(Array.isArray(tarefas) ? tarefas : []);
      renderSalas(Array.isArray(equipamentos) ? equipamentos : []);
      renderMural(Array.isArray(mural) ? mural : []);
    } catch (err) {
      avisar(err.message || 'Não foi possível carregar os dados.', 'erro');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const nome = (FG.session && FG.session.get && FG.session.get('fit_user_name')) || 'Colaborador';
    const academia = (FG.session && FG.session.get && FG.session.get('fit_academy_name')) || 'Academia';
    const setTxt = (id, t) => { const e = document.getElementById(id); if (e) e.textContent = t; };
    setTxt('funcNome', nome);
    setTxt('funcAvatar', nome.charAt(0).toUpperCase());
    setTxt('funcAcademia', academia);
    carregarTudo();
  });
})();
