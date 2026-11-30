/* FitGesty Admin — Aba "Alunos interessados" (Funil Pro de captação de alunos, Onda 3C).
   Renderização estritamente via DOM + textContent (zero innerHTML com dados externos). */
(function () {
  'use strict';

  var STATUS_OPCOES = [
    ['novo', 'Novo'],
    ['em_contato', 'Em contato'],
    ['aguardando_retorno', 'Aguardando retorno'],
    ['matriculado', 'Matriculado'],
    ['descartado', 'Descartado']
  ];

  var captacaoDisponivel = true;
  var captacaoPlano = '';
  var captacaoLeads = [];
  var captacaoPromise = null;
  var captacaoPayloadCache = null;

  function formatarData(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR');
  }

  function formatarTelefone(raw) {
    var d = String(raw || '').replace(/\D/g, '');
    if (d.length === 11) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7);
    if (d.length === 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
    return raw || '—';
  }

  function criarCelula(texto, classe) {
    var td = document.createElement('td');
    if (classe) td.className = classe;
    td.textContent = texto;
    return td;
  }

  async function excluirLeadAluno(id, nome) {
    if (!(await FGAcoes.confirmar('Excluir o interessado ' + (nome || 'selecionado') + '? Esta ação não pode ser desfeita.'))) return;
    try {
      var res = await FG.apiFetch('/api/captacao/alunos/' + encodeURIComponent(id), { method: 'DELETE' });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(data.error || 'Não foi possível excluir.');
      captacaoLeads = captacaoLeads.filter(function (x) { return String(x.id) !== String(id); });
      renderCaptacaoAlunos();
      if (typeof showToast === 'function') showToast('Interessado excluído.');
    } catch (err) {
      if (typeof showToast === 'function') showToast(err.message || 'Erro ao excluir.', 'error');
    }
  }

  async function atualizarStatusLeadAluno(id, status) {
    try {
      var res = await FG.apiFetch('/api/captacao/alunos/' + encodeURIComponent(id), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: status })
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(data.error || 'Erro ao atualizar status.');
      var item = captacaoLeads.find(function (x) { return String(x.id) === String(id); });
      if (item) item.status = status;
      renderCaptacaoAlunos();
      if (typeof showToast === 'function') showToast('Status atualizado.');
    } catch (err) {
      if (typeof showToast === 'function') showToast(err.message || 'Erro ao atualizar status.', 'error');
      await loadLeads();
    }
  }

  function atualizarSeloPlanoSidebar() {
    var planEl = document.getElementById('sidebarAcademyPlan');
    if (!planEl) return;
    if (captacaoPlano) {
      planEl.textContent = 'Plano ' + captacaoPlano;
      planEl.hidden = false;
    } else {
      planEl.hidden = true;
    }
  }

  function renderCaptacaoAlunos() {
    var avisoEl = document.getElementById('captacaoPlanoAviso');
    var conteudoEl = document.getElementById('captacaoConteudo');
    var tableBody = document.getElementById('tableLeads');
    var badgeNav = document.getElementById('navBadgeLeads');
    var kpiTotal = document.getElementById('kpiLeadsTotal');
    var kpiNovos = document.getElementById('kpiLeadsNovos');

    atualizarSeloPlanoSidebar();

    if (!captacaoDisponivel) {
      if (conteudoEl) conteudoEl.hidden = true;
      if (avisoEl) {
        avisoEl.hidden = false;
        avisoEl.textContent = 'O funil de alunos interessados faz parte do plano Pro. Com ele, sua academia aparece para quem procura academia na sua cidade pelo site da FitGesty, e os interessados chegam direto aqui. Para mudar de plano, fale com a equipe FitGesty.';
      }
      if (badgeNav) badgeNav.textContent = 'Pro';
      return;
    }

    if (avisoEl) avisoEl.hidden = true;
    if (conteudoEl) conteudoEl.hidden = false;

    var novos = captacaoLeads.filter(function (l) { return (l.status || 'novo') === 'novo'; }).length;
    if (badgeNav) badgeNav.textContent = String(captacaoLeads.length);
    if (kpiTotal) kpiTotal.textContent = String(captacaoLeads.length);
    if (kpiNovos) kpiNovos.textContent = String(novos);

    if (!tableBody) return;
    tableBody.innerHTML = '';

    var busca = (document.getElementById('buscaLeadInput')?.value || '').trim().toLowerCase();
    var filtrados = captacaoLeads.filter(function (l) {
      if (!busca) return true;
      var mods = Array.isArray(l.modalidades) ? l.modalidades.join(' ') : '';
      return String(l.nome || '').toLowerCase().includes(busca) ||
        String(l.whatsapp || '').toLowerCase().includes(busca) ||
        mods.toLowerCase().includes(busca);
    });

    if (filtrados.length === 0) {
      var trVazio = document.createElement('tr');
      var tdVazio = criarCelula('Nenhum interessado ainda. Quem procura academia pelo FitGesty na sua cidade aparece aqui.', 'fg-captacao-empty');
      tdVazio.colSpan = 8;
      trVazio.appendChild(tdVazio);
      tableBody.appendChild(trVazio);
      return;
    }

    filtrados.forEach(function (l) {
      var tr = document.createElement('tr');
      tr.appendChild(criarCelula(formatarData(l.criado_em || l.created_at)));

      var tdNome = document.createElement('td');
      var strongNome = document.createElement('strong');
      strongNome.textContent = l.nome || '—';
      tdNome.appendChild(strongNome);
      tr.appendChild(tdNome);

      var tdWa = document.createElement('td');
      var digits = String(l.whatsapp || '').replace(/\D/g, '');
      if (digits.length === 10 || digits.length === 11) {
        var link = document.createElement('a');
        link.className = 'fg-captacao-wa-link';
        link.href = 'https://wa.me/55' + digits;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = formatarTelefone(digits);
        tdWa.appendChild(link);
      } else {
        tdWa.textContent = '—';
      }
      tr.appendChild(tdWa);

      tr.appendChild(criarCelula(l.email || '—'));
      tr.appendChild(criarCelula(Array.isArray(l.modalidades) && l.modalidades.length ? l.modalidades.join(', ') : '—'));
      tr.appendChild(criarCelula(l.periodo_contato || '—'));
      tr.appendChild(criarCelula(l.observacao || '—', 'fg-captacao-obs-cell'));

      var tdStatus = document.createElement('td');
      var sel = document.createElement('select');
      sel.className = 'fg-select fg-captacao-status-select';
      sel.setAttribute('aria-label', 'Status de ' + (l.nome || 'interessado'));
      STATUS_OPCOES.forEach(function (opt) {
        var o = document.createElement('option');
        o.value = opt[0];
        o.textContent = opt[1];
        if ((l.status || 'novo') === opt[0]) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        atualizarStatusLeadAluno(l.id, sel.value);
      });
      tdStatus.appendChild(sel);
      tr.appendChild(tdStatus);

      var tdExcluir = document.createElement('td');
      var btnExcluir = document.createElement('button');
      btnExcluir.type = 'button';
      btnExcluir.className = 'fg-btn fg-btn-danger fg-captacao-delete-btn';
      btnExcluir.textContent = 'Excluir';
      btnExcluir.setAttribute('aria-label', 'Excluir interessado ' + (l.nome || ''));
      btnExcluir.addEventListener('click', function () { excluirLeadAluno(l.id, l.nome || ''); });
      tdExcluir.appendChild(btnExcluir);
      tr.appendChild(tdExcluir);

      tableBody.appendChild(tr);
    });
  }

  async function loadLeads(forcar) {
    if (!forcar && captacaoPromise) return captacaoPromise;
    var tableBody = document.getElementById('tableLeads');
    var avisoEl = document.getElementById('captacaoPlanoAviso');
    var conteudoEl = document.getElementById('captacaoConteudo');
    var exec = (async function () {
      try {
        var res = await FG.apiFetch('/api/captacao/alunos');
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            if (conteudoEl) conteudoEl.hidden = true;
            if (avisoEl) {
              avisoEl.hidden = false;
              avisoEl.textContent = 'Acesso restrito ao gestor da academia.';
            }
          }
          captacaoPayloadCache = { disponivel: false, leads: [] };
          return captacaoPayloadCache;
        }

        var payload = await res.json();
        captacaoDisponivel = Boolean(payload && payload.disponivel);
        captacaoPlano = (payload && payload.plano) ? String(payload.plano) : (captacaoDisponivel ? 'Pro' : '');
        captacaoLeads = Array.isArray(payload && payload.leads) ? payload.leads : [];
        captacaoPayloadCache = { disponivel: captacaoDisponivel, plano: captacaoPlano, leads: captacaoLeads };
        if (typeof stateLeads !== 'undefined') stateLeads = captacaoLeads;
        renderCaptacaoAlunos();
        return captacaoPayloadCache;
      } catch (err) {
        if (tableBody) {
          tableBody.innerHTML = '';
          var trErr = document.createElement('tr');
          var tdErr = criarCelula('Erro ao carregar alunos interessados.', 'fg-captacao-empty');
          tdErr.colSpan = 8;
          trErr.appendChild(tdErr);
          tableBody.appendChild(trErr);
        }
        return { disponivel: false, leads: [] };
      } finally {
        captacaoPromise = null;
      }
    })();
    captacaoPromise = exec;
    return exec;
  }

  function bindUi() {
    var buscaInp = document.getElementById('buscaLeadInput');
    if (buscaInp && !buscaInp.dataset.captacaoBound) {
      buscaInp.dataset.captacaoBound = '1';
      buscaInp.addEventListener('input', renderCaptacaoAlunos);
    }
  }

  window.FGAdminCaptacao = {
    load: loadLeads,
    getData: function () { return captacaoPayloadCache; },
    render: renderCaptacaoAlunos
  };

  if (typeof window !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bindUi);
    } else {
      bindUi();
    }
  }
})();
