/*
  =============================================================================
  FitGesty — Início do dono (Onda 7)
  - Delegação de eventos: o HTML não tem mais handlers inline (onclick/onchange/oninput).
    data-view navega; data-on-click/change/input chama a função nomeada.
  - "Próximas ações" e "Primeiros passos" a partir dos dados já carregados.
  - Indicador "Vencendo em 7 dias".
  =============================================================================
*/
(function () {
  'use strict';

  document.addEventListener('click', (ev) => {
    const alvo = ev.target && ev.target.closest ? ev.target : null;
    if (!alvo) return;
    const navegar = alvo.closest('[data-view]');
    if (navegar) {
      if (typeof window.switchView === 'function') window.switchView(navegar.getAttribute('data-view'));
      return;
    }
    const acao = alvo.closest('[data-on-click]');
    if (acao) {
      const f = window[acao.getAttribute('data-on-click')];
      if (typeof f === 'function') f();
    }
  });

  ['change', 'input'].forEach((tipo) => {
    const attr = `data-on-${tipo}`;
    document.addEventListener(tipo, (ev) => {
      const el = ev.target && ev.target.closest ? ev.target.closest(`[${attr}]`) : null;
      if (!el) return;
      const f = window[el.getAttribute(attr)];
      if (typeof f === 'function') f(el.value);
    });
  });

  window.toggleMenuDono = function () {
    document.getElementById('appSidebar')?.classList.toggle('open');
  };

  window.limparFiltroDespesas = function () {
    const filtro = document.getElementById('filtroMesDespesas');
    if (filtro) filtro.value = '';
    if (typeof window.renderTabelaDespesas === 'function') window.renderTabelaDespesas();
  };

  const dataHojeDono = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const limiteDono = (dias) => {
    const d = new Date();
    d.setDate(d.getDate() + dias);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const elementoDono = (tag, texto, classe) => {
    const el = document.createElement(tag);
    if (texto !== undefined && texto !== null) el.textContent = String(texto);
    if (classe) el.className = classe;
    return el;
  };

  // Vencimentos: vencidos ou que vencem em até 7 dias (usa obterVencimentoAluno de admin-alunos.js).
  function alunosVencendo() {
    const limite = limiteDono(7);
    if (typeof window.obterVencimentoAluno !== 'function') return [];
    const membros = typeof stateMembers !== 'undefined' ? stateMembers : [];
    return membros.filter((m) => {
      const v = window.obterVencimentoAluno(m);
      return Boolean(v) && v <= limite;
    });
  }

  async function calcularProximasAcoes() {
    const equipamentos = typeof stateEquipamentos !== 'undefined' ? stateEquipamentos : [];
    const acoes = [];

    const vencendo = alunosVencendo().length;
    if (vencendo > 0) acoes.push({ texto: `${vencendo} plano(s) vencido(s) ou vencendo em 7 dias`, detalhe: 'Veja quem renovar', view: 'view-vencimentos' });

    let novos = 0;
    try {
      const cap = window.FGAdminCaptacao;
      const leads = cap && typeof cap.getData === 'function' && cap.getData()
        ? cap.getData()
        : (cap && typeof cap.load === 'function' ? await cap.load() : await window.reqAdmin('/api/captacao/alunos'));
      if (leads && leads.disponivel && Array.isArray(leads.leads)) {
        novos = leads.leads.filter((l) => (l.status || 'novo') === 'novo').length;
      }
    } catch (_) { novos = 0; }
    if (novos > 0) acoes.push({ texto: `${novos} interessado(s) novo(s) na captação de alunos`, detalhe: 'Registre o contato no funil', view: 'view-leads' });

    const manutencao = equipamentos.filter((e) => e.status === 'Em manutenção').length;
    if (manutencao > 0) acoes.push({ texto: `${manutencao} equipamento(s) em manutenção`, detalhe: 'Veja o que precisa de conserto', view: 'view-equipamentos' });

    return { acoes };
  }

  function renderProximasAcoes({ acoes }) {
    const lista = document.getElementById('listaProximasAcoes');
    if (!lista) return;
    lista.textContent = '';
    if (!acoes.length) {
      lista.appendChild(elementoDono('p', 'Nenhuma ação pendente agora. Sua academia está em dia.', 'fg-card-sub'));
      return;
    }
    acoes.forEach((a) => {
      const botao = elementoDono('button', null, 'fg-action-tile');
      botao.type = 'button';
      botao.setAttribute('data-view', a.view);
      const texto = elementoDono('div');
      texto.appendChild(elementoDono('div', a.texto, 'fg-action-titulo'));
      texto.appendChild(elementoDono('div', a.detalhe, 'fg-card-sub'));
      botao.appendChild(texto);
      botao.appendChild(elementoDono('span', '→', 'fg-action-seta'));
      lista.appendChild(botao);
    });
  }

  function renderPrimeirosPassos() {
    const card = document.getElementById('cardPrimeirosPassos');
    const lista = document.getElementById('listaPrimeirosPassos');
    const passos = [
      { texto: 'Cadastre o primeiro aluno', feito: (typeof stateMembers !== 'undefined' ? stateMembers : []).length > 0, view: 'view-alunos' },
      { texto: 'Cadastre salas e equipamentos', feito: (typeof stateEquipamentos !== 'undefined' ? stateEquipamentos : []).length > 0, view: 'view-equipamentos' },
      { texto: 'Lance a primeira despesa para ver o resultado', feito: (typeof stateDespesas !== 'undefined' ? stateDespesas : []).length > 0, view: 'view-pagamentos' }
    ];
    if (card) card.hidden = passos.every((p) => p.feito);
    if (!lista) return;
    lista.textContent = '';
    passos.forEach((p) => {
      const linha = elementoDono('div', null, 'fg-reserva-item');
      linha.appendChild(elementoDono('strong', `${p.feito ? '✓' : '○'} ${p.texto}`));
      if (!p.feito) {
        const botao = elementoDono('button', 'Fazer agora', 'fg-btn fg-btn-outline');
        botao.type = 'button';
        botao.setAttribute('data-view', p.view);
        linha.appendChild(botao);
      }
      lista.appendChild(linha);
    });
  }

  window.calcularProximasAcoes = calcularProximasAcoes;
  window.renderInicioDono = function () {
    const vencendo = document.getElementById('metric-vencendo');
    if (vencendo) vencendo.textContent = String(alunosVencendo().length);
    renderPrimeirosPassos();
    calcularProximasAcoes().then(renderProximasAcoes);
  };
})();
