/* ==========================================================================
   FitGesty — Renderizador seguro da tabela de Leads Comerciais (SuperAdmin)
   100% DOM API + textContent (zero innerHTML com dados da API ou do visitante).
   ========================================================================== */
(function (global) {
  'use strict';

  var STATUS_OPCOES = [
    { value: 'novo', label: 'Novo' },
    { value: 'em_contato', label: 'Em contato' },
    { value: 'aguardando_retorno', label: 'Aguardando retorno' },
    { value: 'matriculado', label: 'Matriculado' },
    { value: 'descartado', label: 'Descartado' }
  ];

  function createEl(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function formatWhatsapp(raw) {
    var digits = String(raw || '').replace(/\D/g, '');
    if (digits.length === 11) {
      return '(' + digits.slice(0, 2) + ') ' + digits.slice(2, 7) + '-' + digits.slice(7);
    }
    if (digits.length === 10) {
      return '(' + digits.slice(0, 2) + ') ' + digits.slice(2, 6) + '-' + digits.slice(6);
    }
    return String(raw || '—');
  }

  function parseModalidades(raw) {
    if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
    if (typeof raw === 'string' && raw.trim()) {
      try {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
      } catch {
        return raw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      }
    }
    return [];
  }

  function formatDate(raw) {
    if (!raw) return '—';
    var d = new Date(raw);
    if (Number.isNaN(d.getTime())) return String(raw);
    return d.toLocaleString('pt-BR');
  }

  function createWhatsappNode(raw) {
    var digits = String(raw || '').replace(/\D/g, '');
    var label = formatWhatsapp(raw);
    if (digits.length === 10 || digits.length === 11) {
      var a = createEl('a', 'fg-lead-wa-link', label);
      a.setAttribute('href', 'https://wa.me/55' + digits);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
      return a;
    }
    return createEl('span', '', label);
  }

  function appendDetail(grid, label, valueOrNode, wide) {
    var item = createEl('div', wide ? 'fg-lead-detail-item fg-lead-detail-item--wide' : 'fg-lead-detail-item');
    item.appendChild(createEl('span', 'fg-lead-detail-label', label));
    if (valueOrNode && typeof valueOrNode === 'object' && valueOrNode.tagName) {
      item.appendChild(valueOrNode);
    } else {
      item.appendChild(createEl('span', 'fg-lead-detail-val', valueOrNode || '—'));
    }
    grid.appendChild(item);
  }

  function renderLeadsTable(tbody, leads, opts) {
    if (!tbody) return;
    tbody.innerHTML = '';
    var lista = Array.isArray(leads) ? leads : [];
    var onStatusChange = opts && typeof opts.onStatusChange === 'function' ? opts.onStatusChange : null;
    var onDelete = opts && typeof opts.onDelete === 'function' ? opts.onDelete : null;

    if (lista.length === 0) {
      var emptyTr = createEl('tr');
      var emptyTd = createEl('td', 'fg-lead-empty', 'Nenhum lead recebido ainda.');
      emptyTd.setAttribute('colspan', '6');
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
      return;
    }

    lista.forEach(function (l) {
      var modalidades = parseModalidades(l.modalidades);
      var tr = createEl('tr');

      // 1. Lead & Academia
      var tdNome = createEl('td');
      tdNome.appendChild(createEl('span', 'fg-lead-main-name', l.nome || l.name || '—'));
      tdNome.appendChild(createEl('span', 'fg-lead-sub', l.email || 'Sem e-mail'));
      var acadCidade = [l.nome_academia, l.cidade].filter(Boolean).join(' • ');
      if (acadCidade) tdNome.appendChild(createEl('span', 'fg-lead-meta', acadCidade));

      // 2. WhatsApp
      var tdWpp = createEl('td');
      tdWpp.appendChild(createWhatsappNode(l.whatsapp || l.phone));

      // 3. Operação & Modalidades
      var tdOp = createEl('td');
      tdOp.appendChild(createEl('span', 'fg-lead-main-name', l.situacao_negocio || l.segmento || '—'));
      tdOp.appendChild(createEl('span', 'fg-lead-sub', l.tamanho_alunos || l.alunos || '—'));
      if (modalidades.length > 0) {
        var modResumo = modalidades.slice(0, 2).join(', ') + (modalidades.length > 2 ? ' +' + (modalidades.length - 2) : '');
        tdOp.appendChild(createEl('span', 'fg-lead-meta', modResumo));
      }

      // 4. Objetivo & Data
      var tdObj = createEl('td');
      tdObj.appendChild(createEl('span', 'fg-lead-sub', l.objetivo || '—'));
      tdObj.appendChild(createEl('span', 'fg-lead-meta', formatDate(l.criado_em || l.created_at)));

      // 5. Status (select seguro via addEventListener)
      var tdStatus = createEl('td');
      var statusAtual = String(l.status || 'novo').toLowerCase();
      var select = createEl('select', 'fg-select fg-lead-status-select');
      select.setAttribute('aria-label', 'Alterar status de ' + (l.nome || 'lead'));
      STATUS_OPCOES.forEach(function (opt) {
        var o = createEl('option', '', opt.label);
        o.value = opt.value;
        if (opt.value === statusAtual) o.selected = true;
        select.appendChild(o);
      });
      if (onStatusChange) {
        select.addEventListener('change', function () {
          onStatusChange(l.id, select.value, select);
        });
      }
      tdStatus.appendChild(select);

      // 6. Botão expandir detalhes e Excluir padronizados lado a lado
      var tdAcoes = createEl('td', 'fg-lead-actions-cell');
      var acoesWrap = createEl('div', 'fg-acoes');
      var toggleBtn = createEl('button', 'fg-btn fg-btn-outline fg-lead-toggle-btn', 'Detalhes');
      toggleBtn.type = 'button';
      toggleBtn.setAttribute('aria-expanded', 'false');
      acoesWrap.appendChild(toggleBtn);
      if (onDelete) {
        var delBtn = createEl('button', 'fg-btn fg-btn-danger fg-lead-delete-btn', 'Excluir');
        delBtn.type = 'button';
        delBtn.setAttribute('aria-label', 'Excluir lead ' + (l.nome || ''));
        delBtn.addEventListener('click', function () { onDelete(l.id, l.nome || ''); });
        acoesWrap.appendChild(delBtn);
      }
      tdAcoes.appendChild(acoesWrap);

      tr.appendChild(tdNome);
      tr.appendChild(tdWpp);
      tr.appendChild(tdOp);
      tr.appendChild(tdObj);
      tr.appendChild(tdStatus);
      tr.appendChild(tdAcoes);

      // Linha expansível de detalhes
      var detailsTr = createEl('tr', 'fg-lead-details-row');
      detailsTr.hidden = true;
      var detailsTd = createEl('td', 'fg-lead-details-cell');
      detailsTd.setAttribute('colspan', '6');

      var grid = createEl('div', 'fg-lead-details-grid');
      appendDetail(grid, 'Nome completo', l.nome || l.name || '—');
      appendDetail(grid, 'WhatsApp', createWhatsappNode(l.whatsapp || l.phone));
      appendDetail(grid, 'E-mail', l.email || '—');
      appendDetail(grid, 'Situação', l.situacao_negocio || '—');
      appendDetail(grid, 'Tamanho', l.tamanho_alunos || '—');
      appendDetail(grid, 'Objetivo principal', l.objetivo || '—');
      appendDetail(grid, 'Academia', l.nome_academia || '—');
      appendDetail(grid, 'Cidade', l.cidade || '—');
      appendDetail(grid, 'Data do envio', formatDate(l.criado_em || l.created_at));

      var modWrap = createEl('div', 'fg-lead-badges');
      if (modalidades.length > 0) {
        modalidades.forEach(function (m) {
          modWrap.appendChild(createEl('span', 'fg-badge blue', m));
        });
      } else {
        modWrap.appendChild(createEl('span', 'fg-lead-detail-val', l.segmento || '—'));
      }
      appendDetail(grid, 'Modalidades', modWrap, true);
      appendDetail(grid, 'Observação', l.observacao || '—', true);

      var origemTexto = [
        l.utm_source ? 'UTM: ' + l.utm_source + (l.utm_campaign ? ' / ' + l.utm_campaign : '') : 'Origem: Direto',
        l.dispositivo ? 'Dispositivo: ' + l.dispositivo : null,
        l.consentimento_em ? 'LGPD confirmado em ' + formatDate(l.consentimento_em) : null,
        l.segmento ? 'Segmento legado: ' + l.segmento : null
      ].filter(Boolean).join(' • ');
      appendDetail(grid, 'Rastreamento & LGPD', origemTexto, true);

      detailsTd.appendChild(grid);
      detailsTr.appendChild(detailsTd);

      toggleBtn.addEventListener('click', function () {
        var willOpen = Boolean(detailsTr.hidden);
        detailsTr.hidden = !willOpen;
        toggleBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        toggleBtn.textContent = willOpen ? 'Ocultar' : 'Detalhes';
      });

      tbody.appendChild(tr);
      tbody.appendChild(detailsTr);
    });
  }

  global.FGSuperAdminLeads = {
    renderLeadsTable: renderLeadsTable,
    formatWhatsapp: formatWhatsapp,
    parseModalidades: parseModalidades
  };
})(window);
