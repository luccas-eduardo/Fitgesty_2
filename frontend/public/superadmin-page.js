/* FitGesty — superadmin-page.js (script antes inline em superadmin.html: painel master, planos SaaS, despesas e academias) */
    // Sessão isolada por aba (sessionStorage, ver session.js). O auth-guard revalida no servidor antes de revelar a página.
    const saRole = FG.session.role();
    const saToken = FG.session.token();
    if (!saToken || saRole !== 'superadmin') {
      window.location.href = '/login.html';
    }

    (typeof FGAcoes !== 'undefined') && FGAcoes.registrar({ removerPlanoSaas: (el) => removerPlanoSaas(Number(el.dataset.arg)), excluirDespesaSa: (el) => excluirDespesaSa(el.dataset.arg), alterarStatusAcad: (el, valor) => alterarStatusAcad(el.dataset.arg, valor), excluirAcad: (el) => excluirAcad(el.dataset.arg, el.dataset.arg2) });
    const escapeHtml = (val = '') =>
      String(val).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const formatBRL = (val) =>
      Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

    function showToast(message, type = 'success') {
      let container = document.getElementById('toast-container');
      if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        container.className = 'fg-toast-container';
        document.body.appendChild(container);
      }
      const toast = document.createElement('div');
      toast.setAttribute('role', 'alert');
      toast.className = `fg-toast ${type === 'error' ? 'fg-toast-error' : 'fg-toast-success'}`;
      toast.textContent = message;
      container.appendChild(toast);
      setTimeout(() => toast.remove(), 4000);
    }

    function switchSaView(viewId) {
      document.querySelectorAll('.view-panel').forEach(p => p.classList.remove('active'));
      document.getElementById(viewId)?.classList.add('active');
      document.querySelectorAll('.fg-nav-item').forEach(btn => {
        const active = btn.getAttribute('data-view') === viewId;
        btn.classList.toggle('active', active);
        if (active) document.getElementById('saTopCrumb').textContent = btn.getAttribute('data-crumb') || '';
      });
      document.getElementById('appSidebar')?.classList.remove('open');
    }

    // Logout real: revoga o token no servidor e limpa a sessão desta aba (ver session.js).
    function logoutSa() {
      return FG.logout('/login.html');
    }

    async function reqSa(url, method = 'GET', body = null) {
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
      if (!res.ok) throw new Error((data && data.error) || `Erro HTTP ${res.status}`);
      return data;
    }

    // ── PLANOS SAAS & DESPESAS DO SUPER ADMIN ───────────────────────────────
    const SA_PLANOS_KEY = 'fitgesty_superadmin_planos_v1';
    const SA_DESPESAS_KEY = 'fitgesty_superadmin_despesas_v1';

    const SA_PLANOS_PADRAO = [
      { id: 'Starter', nome: 'Starter (1 unidade)', preco: 149 },
      { id: 'Pro', nome: 'Pro (Completo)', preco: 299 },
      { id: 'Enterprise', nome: 'Enterprise Multi-Unidade', preco: 499 }
    ];

    let saPlanos = SA_PLANOS_PADRAO.slice();
    let saDespesas = [];
    let saAcademies = [];

    // Planos SaaS e despesas da plataforma ficam no SERVIDOR (tabela plataforma_config).
    // Uma única migração copia o que estava no navegador (localStorage) para o servidor.
    // Alunos interessados de cada academia (acesso completo do superadmin).
    document.getElementById('tableSaAcademies')?.addEventListener('click', async (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-int-id]') : null;
      if (!btn) return;
      const academiaId = btn.getAttribute('data-int-id');
      const linhaAcademia = btn.closest('tr');
      const aberta = document.querySelector('tr[data-int-for="' + academiaId + '"]');
      if (aberta) { aberta.remove(); return; }
      const linha = document.createElement('tr');
      linha.setAttribute('data-int-for', academiaId);
      const celula = document.createElement('td');
      celula.colSpan = 5;
      celula.textContent = 'Carregando interessados...';
      linha.appendChild(celula);
      linhaAcademia.after(linha);
      try {
        const leads = await reqSa('/api/superadmin/academies/' + encodeURIComponent(academiaId) + '/alunos');
        renderInteressadosSa(celula, academiaId, Array.isArray(leads) ? leads : []);
      } catch (err) {
        celula.textContent = err.message || 'Erro ao carregar os interessados.';
      }
    });

    function renderInteressadosSa(celula, academiaId, leads) {
      celula.textContent = '';
      const titulo = document.createElement('p');
      titulo.className = 'fg-card-sub fg-sa-09';
      titulo.textContent = leads.length
        ? leads.length + ' interessado(s) no funil de captação de alunos desta academia.'
        : 'Nenhum interessado registrado nesta academia.';
      celula.appendChild(titulo);
      if (!leads.length) return;

      const tabela = document.createElement('table');
      const cab = document.createElement('tr');
      ['Data', 'Nome', 'WhatsApp', 'Modalidades', 'Período', 'Status', ''].forEach((t) => {
        const th = document.createElement('th');
        th.textContent = t;
        cab.appendChild(th);
      });
      const thead = document.createElement('thead');
      thead.appendChild(cab);
      tabela.appendChild(thead);

      const tbody = document.createElement('tbody');
      leads.forEach((l) => {
        const tr = document.createElement('tr');
        const add = (texto) => {
          const td = document.createElement('td');
          td.textContent = texto;
          tr.appendChild(td);
        };
        add(l.criado_em ? new Date(l.criado_em).toLocaleDateString('pt-BR') : '—');
        add(l.nome || '—');
        add(l.whatsapp || '—');
        add(Array.isArray(l.modalidades) ? l.modalidades.join(', ') : '—');
        add(l.periodo_contato || '—');

        const tdStatus = document.createElement('td');
        const sel = document.createElement('select');
        sel.className = 'fg-select';
        sel.setAttribute('aria-label', 'Status de ' + (l.nome || 'interessado'));
        [
          ['novo', 'Novo'], ['em_contato', 'Em contato'], ['aguardando_retorno', 'Aguardando retorno'],
          ['matriculado', 'Matriculado'], ['descartado', 'Descartado']
        ].forEach(([st, rotulo]) => {
          const o = document.createElement('option');
          o.value = st;
          o.textContent = rotulo;
          if ((l.status || 'novo') === st) o.selected = true;
          sel.appendChild(o);
        });
        sel.addEventListener('change', async () => {
          try {
            await reqSa('/api/superadmin/academies/' + encodeURIComponent(academiaId) + '/alunos/' + encodeURIComponent(l.id), 'PUT', { status: sel.value });
            showToast('Status atualizado.');
          } catch (err) {
            showToast(err.message || 'Erro ao atualizar o status.', 'error');
          }
        });
        tdStatus.appendChild(sel);
        tr.appendChild(tdStatus);

        const tdAcao = document.createElement('td');
        const bt = document.createElement('button');
        bt.type = 'button';
        bt.className = 'fg-btn fg-btn-danger';
        bt.textContent = 'Excluir';
        bt.addEventListener('click', async () => {
          if (!(await FGAcoes.confirmar('Excluir o interessado ' + (l.nome || '') + '? Esta ação não pode ser desfeita.'))) return;
          try {
            await reqSa('/api/superadmin/academies/' + encodeURIComponent(academiaId) + '/alunos/' + encodeURIComponent(l.id), 'DELETE');
            tr.remove();
            showToast('Interessado excluído.');
          } catch (err) {
            showToast(err.message || 'Erro ao excluir.', 'error');
          }
        });
        tdAcao.appendChild(bt);
        tr.appendChild(tdAcao);
        tbody.appendChild(tr);
      });
      tabela.appendChild(tbody);
      celula.appendChild(tabela);
    }

    // Pedidos de privacidade (LGPD): leitura e andamento pelo superadmin.
    const ROTULOS_PEDIDO = { acesso: 'Ver dados', correcao: 'Corrigir dados', exclusao: 'Excluir dados' };
    const ROTULOS_PRIV_STATUS = { aberto: 'Aberto', em_analise: 'Em análise', concluido: 'Concluído' };

    async function carregarPrivacidadeSa() {
      const tbody = document.getElementById('tablePrivacidadeSa');
      if (!tbody) return;
      let pedidos = [];
      try {
        pedidos = await reqSa('/api/superadmin/privacidade/pedidos');
      } catch (err) {
        showToast(err.message || 'Não foi possível carregar os pedidos de privacidade.', 'error');
      }
      tbody.textContent = '';
      if (!Array.isArray(pedidos) || pedidos.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 7;
        td.className = 'fg-captacao-empty';
        td.textContent = 'Nenhum pedido de privacidade recebido.';
        tr.appendChild(td);
        tbody.appendChild(tr);
        return;
      }
      pedidos.forEach((p) => {
        const tr = document.createElement('tr');
        const add = (texto) => {
          const td = document.createElement('td');
          td.textContent = texto;
          tr.appendChild(td);
        };
        add(p.criado_em ? new Date(p.criado_em).toLocaleDateString('pt-BR') : '—');
        add(p.nome || '—');
        add(p.contato || '—');
        add(ROTULOS_PEDIDO[p.tipo] || p.tipo || '—');
        add(p.observacao || '—');
        const tdStatus = document.createElement('td');
        const sel = document.createElement('select');
        sel.className = 'fg-select';
        sel.setAttribute('aria-label', 'Andamento do pedido de ' + (p.nome || 'titular'));
        Object.keys(ROTULOS_PRIV_STATUS).forEach((st) => {
          const o = document.createElement('option');
          o.value = st;
          o.textContent = ROTULOS_PRIV_STATUS[st];
          if ((p.status || 'aberto') === st) o.selected = true;
          sel.appendChild(o);
        });
        sel.addEventListener('change', async () => {
          try {
            await reqSa('/api/superadmin/privacidade/pedidos/' + encodeURIComponent(p.id), 'PUT', { status: sel.value });
            showToast('Andamento atualizado.');
          } catch (err) {
            showToast(err.message || 'Erro ao atualizar o andamento.', 'error');
          }
        });
        tdStatus.appendChild(sel);
        tr.appendChild(tdStatus);
        const tdAcao = document.createElement('td');
        const btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'fg-btn fg-btn-danger';
        btnDel.textContent = 'Excluir';
        btnDel.setAttribute('aria-label', 'Excluir pedido de privacidade de ' + (p.nome || 'titular'));
        btnDel.addEventListener('click', async () => {
          const ok = await FGAcoes.confirmar('Excluir pedido de ' + (p.nome || 'titular') + '? Esta ação não pode ser desfeita.');
          if (!ok) return;
          try {
            await reqSa('/api/superadmin/privacidade/pedidos/' + encodeURIComponent(p.id), 'DELETE');
            showToast('Pedido de privacidade excluído.');
            await carregarPrivacidadeSa();
          } catch (err) {
            showToast(err.message || 'Erro ao excluir pedido.', 'error');
          }
        });
        tdAcao.appendChild(btnDel);
        tr.appendChild(tdAcao);
        tbody.appendChild(tr);
      });
    }

    // ── Onda 8: delegação do superadmin (sem handlers inline) ─────────────
    const ACOES_SA = {
      logoutSa: () => logoutSa(),
      salvarPlanosSaas: () => salvarPlanosSaas(),
      renderEmpresasSa: (v) => renderEmpresasSa(v),
      renderTabelaDespesasSa: () => renderTabelaDespesasSa(),
      toggleNovaAcademia: () => toggleNovaAcademia(),
      toggleMenuSa: () => toggleMenuSa(),
      limparFiltroDespesasSa: () => limparFiltroDespesasSa()
    };
    document.addEventListener('click', (ev) => {
      const alvo = ev.target && ev.target.closest ? ev.target : null;
      if (!alvo) return;
      const nav = alvo.closest('[data-view]');
      if (nav) { switchSaView(nav.getAttribute('data-view')); return; }
      const acao = alvo.closest('[data-on-click]');
      if (acao && ACOES_SA[acao.getAttribute('data-on-click')]) ACOES_SA[acao.getAttribute('data-on-click')]();
    });
    ['change', 'input'].forEach((tipo) => {
      document.addEventListener(tipo, (ev) => {
        const el = ev.target && ev.target.closest ? ev.target.closest('[data-on-' + tipo + ']') : null;
        if (!el) return;
        const f = ACOES_SA[el.getAttribute('data-on-' + tipo)];
        if (f) f(el.value);
      });
    });

    function toggleNovaAcademia() {
      const painel = document.getElementById('saNovaAcademiaPainel');
      if (!painel) return;
      painel.hidden = !painel.hidden;
      const btn = document.getElementById('btnToggleNovaAcademia');
      if (btn) btn.textContent = painel.hidden ? '+ Nova academia' : 'Fechar cadastro';
      if (!painel.hidden) painel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function toggleMenuSa() {
      document.getElementById('appSidebar')?.classList.toggle('open');
    }

    function limparFiltroDespesasSa() {
      const filtro = document.getElementById('saFiltroMesDespesas');
      if (filtro) filtro.value = '';
      renderTabelaDespesasSa();
    }

    async function carregarPlataforma() {
      try {
        const dados = await reqSa('/api/superadmin/plataforma');
        let planosLocal = null;
        let despesasLocal = null;
        try { planosLocal = JSON.parse(localStorage.getItem(SA_PLANOS_KEY) || 'null'); } catch (_) { planosLocal = null; }
        try { despesasLocal = JSON.parse(localStorage.getItem(SA_DESPESAS_KEY) || 'null'); } catch (_) { despesasLocal = null; }
        if (!dados.planos && Array.isArray(planosLocal) && planosLocal.length) {
          await reqSa('/api/superadmin/plataforma/planos', 'PUT', { planos: planosLocal });
          dados.planos = planosLocal;
        }
        if (!dados.despesas && Array.isArray(despesasLocal) && despesasLocal.length) {
          await reqSa('/api/superadmin/plataforma/despesas', 'PUT', { despesas: despesasLocal });
          dados.despesas = despesasLocal;
        }
        localStorage.removeItem(SA_PLANOS_KEY);
        localStorage.removeItem(SA_DESPESAS_KEY);
        saPlanos = Array.isArray(dados.planos) && dados.planos.length ? dados.planos : SA_PLANOS_PADRAO.slice();
        saDespesas = Array.isArray(dados.despesas) ? dados.despesas : [];
      } catch (err) {
        showToast(err.message || 'Não foi possível carregar os planos e despesas da plataforma.', 'error');
      }
      renderPlanosSaas();
      renderTabelaDespesasSa();
      atualizarResumoFinanceiroSa();
    }

    async function persistirPlanos() {
      try {
        await reqSa('/api/superadmin/plataforma/planos', 'PUT', { planos: saPlanos });
        return true;
      } catch (err) {
        showToast(err.message || 'Não foi possível salvar os planos SaaS.', 'error');
        return false;
      }
    }

    async function persistirDespesas() {
      try {
        await reqSa('/api/superadmin/plataforma/despesas', 'PUT', { despesas: saDespesas });
        return true;
      } catch (err) {
        showToast(err.message || 'Não foi possível salvar as despesas da plataforma.', 'error');
        return false;
      }
    }

    function renderPlanosSaas() {
      const sel = document.getElementById('acadPlan');
      if (sel) {
        sel.innerHTML = saPlanos.map(p =>
          `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nome)} (${formatBRL(p.preco)}/mês)</option>`
        ).join('');
      }

      const editor = document.getElementById('saPlanosEditor');
      if (editor) {
        editor.innerHTML = saPlanos.map((p, idx) => `
          <div class="fg-u-01">
            <div class="fg-u-02">
              <label class="fg-u-03">Nome do plano SaaS</label>
              ${saPlanos.length > 1 ? `<button type="button" data-acao="removerPlanoSaas" data-arg="${idx}" class="fg-btn fg-btn-danger">Excluir</button>` : ''}
            </div>
            <input type="text" class="fg-input sa-plano-nome" data-idx="${idx}" value="${escapeHtml(p.nome)}">
            <label class="fg-u-03">Valor mensal (R$)</label>
            <input type="number" step="0.01" class="fg-input sa-plano-preco" data-idx="${idx}" value="${Number(p.preco || 0)}">
          </div>
        `).join('');
      }
    }

    async function salvarPlanosSaas() {
      document.querySelectorAll('.sa-plano-nome').forEach(inp => {
        const idx = Number(inp.getAttribute('data-idx'));
        if (saPlanos[idx]) {
          saPlanos[idx].nome = inp.value.trim() || saPlanos[idx].nome;
        }
      });
      document.querySelectorAll('.sa-plano-preco').forEach(inp => {
        const idx = Number(inp.getAttribute('data-idx'));
        if (saPlanos[idx]) {
          saPlanos[idx].preco = Number(inp.value || 0);
        }
      });
      const ok = await persistirPlanos();
      if (!ok) return;
      renderPlanosSaas();
      renderEmpresasSa();
      atualizarResumoFinanceiroSa();
      showToast('Valores dos planos SaaS atualizados!');
    }

    async function removerPlanoSaas(idx) {
      const copia = saPlanos.slice();
      saPlanos.splice(idx, 1);
      const ok = await persistirPlanos();
      if (!ok) { saPlanos = copia; return; }
      renderPlanosSaas();
      atualizarResumoFinanceiroSa();
      showToast('Plano SaaS removido.');
    }

    document.getElementById('formNovoPlanoSaas')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nome = document.getElementById('saNovoPlanoNome').value.trim();
      const preco = Number(document.getElementById('saNovoPlanoPreco').value || 0);
      if (!nome) return;
      saPlanos.push({ id: nome, nome, preco });
      const ok = await persistirPlanos();
      if (!ok) { saPlanos.pop(); return; }
      e.target.reset();
      renderPlanosSaas();
      atualizarResumoFinanceiroSa();
      showToast(`Plano SaaS "${nome}" lançado!`);
    });

    function obterPrecoPlanoSaas(planKey) {
      const k = String(planKey || '').toLowerCase();
      const encontrado = saPlanos.find(p =>
        String(p.id).toLowerCase() === k ||
        String(p.nome).toLowerCase().includes(k) ||
        k.includes(String(p.id).toLowerCase())
      );
      return encontrado ? Number(encontrado.preco || 0) : 299;
    }

    function formatarLabelPlanoSaas(planKey) {
      const k = String(planKey || '').toLowerCase();
      const encontrado = saPlanos.find(p =>
        String(p.id).toLowerCase() === k ||
        String(p.nome).toLowerCase().includes(k)
      );
      if (encontrado) return `${encontrado.nome} (${formatBRL(encontrado.preco)}/mês)`;
      return `${planKey || 'Pro'} (${formatBRL(obterPrecoPlanoSaas(planKey))}/mês)`;
    }

    function atualizarResumoFinanceiroSa() {
      carregarResumoSa();
    }

    // Receita mensal, despesas e lucro vêm do servidor (regra única, sem cálculo no navegador).
    async function carregarResumoSa() {
      try {
        const r = await reqSa('/api/superadmin/resumo');
        document.getElementById('saMrrVal').textContent = formatBRL(r.receitaMensal);
        document.getElementById('saLucroSub').textContent = `Líquido: ${formatBRL(r.lucro)}`;
        document.getElementById('saFinReceita').textContent = formatBRL(r.receitaMensal);
        document.getElementById('saFinDespesas').textContent = formatBRL(r.totalDespesas);
        const lucroEl = document.getElementById('saFinLucro');
        lucroEl.textContent = formatBRL(r.lucro);
        lucroEl.style.color = r.lucro >= 0 ? 'var(--fg-success)' : 'var(--fg-danger)';
      } catch (err) {
        showToast(err.message || 'Não foi possível calcular o resumo financeiro.', 'error');
      }
    }

    function renderTabelaDespesasSa() {
      const filtroMes = document.getElementById('saFiltroMesDespesas')?.value || '';
      const filtradas = filtroMes ? saDespesas.filter(d => d.mes === filtroMes) : saDespesas;
      const total = filtradas.reduce((acc, d) => acc + Number(d.valor || 0), 0);

      document.getElementById('saExtratoDespesasSub').textContent = `${filtradas.length} lançamento(s) • Total de ${formatBRL(total)}`;

      const tb = document.getElementById('tableSaDespesas');
      if (!tb) return;

      tb.innerHTML = filtradas.length === 0
        ? '<tr><td colspan="5" class="fg-u-07">Nenhuma despesa SaaS lançada.</td></tr>'
        : filtradas.map(d => `<tr>
            <td><strong>${escapeHtml(d.mes || '—')}</strong></td>
            <td><span class="fg-badge blue">${escapeHtml(d.categoria || 'Outros')}</span></td>
            <td>${escapeHtml(d.descricao || '')}</td>
            <td class="fg-u-16">${formatBRL(d.valor)}</td>
            <td><button type="button" class="fg-btn fg-btn-danger" data-acao="excluirDespesaSa" data-arg="${escapeHtml(d.id)}">Excluir</button></td>
          </tr>`).join('');
    }

    document.getElementById('formSaNovaDespesa')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const mes = document.getElementById('saDespMes').value;
      const categoria = document.getElementById('saDespCategoria').value;
      const descricao = document.getElementById('saDespDescricao').value.trim();
      const valor = Number(document.getElementById('saDespValor').value || 0);

      saDespesas.unshift({ id: `sa_d_${Date.now()}`, mes, categoria, descricao, valor });
      const ok = await persistirDespesas();
      if (!ok) { saDespesas.shift(); return; }
      e.target.reset();
      document.getElementById('saDespMes').value = mes;
      renderTabelaDespesasSa();
      atualizarResumoFinanceiroSa();
      showToast('Despesa SaaS registrada!');
    });

    async function excluirDespesaSa(id) {
      if (!(await FGAcoes.confirmar('Excluir esta despesa da plataforma? Esta ação não pode ser desfeita.'))) return;
      const copia = saDespesas.slice();
      saDespesas = saDespesas.filter(d => d.id !== id);
      const ok = await persistirDespesas();
      if (!ok) { saDespesas = copia; return; }
      renderTabelaDespesasSa();
      atualizarResumoFinanceiroSa();
      showToast('Despesa removida.');
    }

    // ── EMPRESAS CLIENTES & LEADS (renderização/drawer em superadmin-empresas.js) ──
    function renderEmpresasSa() {
      if (window.FGSuperAdminEmpresas) {
        window.FGSuperAdminEmpresas.render(saAcademies, {
          reqSa, showToast, escapeHtml, reload: carregarPainelSuperAdmin
        });
      }
    }

    window.FGSuperAdminEmpresas?.bind({
      reqSa, showToast, escapeHtml, reload: carregarPainelSuperAdmin
    });

    async function carregarPainelSuperAdmin() {
      await carregarPlataforma();
      await carregarPrivacidadeSa();
      try {
        const [academies, leads] = await Promise.all([
          reqSa('/api/superadmin/academies'),
          reqSa('/api/leads').catch(() => [])
        ]);

        saAcademies = Array.isArray(academies) ? academies : [];
        const listaLeads = Array.isArray(leads) ? leads : [];

        document.getElementById('saLeadsTotal').textContent = listaLeads.length;
        document.getElementById('saBadgeLeads').textContent = listaLeads.length;

        renderEmpresasSa();

        const tbLeads = document.getElementById('tableSaLeads');
        if (window.FGSuperAdminLeads && tbLeads) {
          window.FGSuperAdminLeads.renderLeadsTable(tbLeads, listaLeads, {
            onStatusChange: alterarStatusLeadSa,
            onDelete: excluirLeadSa
          });
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    }

    async function excluirLeadSa(id, nome) {
      if (!(await FGAcoes.confirmar('Excluir o lead ' + (nome || 'selecionado') + '? Esta ação não pode ser desfeita.'))) return;
      try {
        await reqSa('/api/leads/' + encodeURIComponent(id), 'DELETE');
        showToast('Lead excluído.');
        await carregarPainelSuperAdmin();
      } catch (err) {
        showToast(err.message || 'Erro ao excluir o lead.', 'error');
      }
    }

    async function alterarStatusLeadSa(id, status) {
      try {
        await reqSa(`/api/leads/${encodeURIComponent(id)}`, 'PUT', { status });
        showToast('Status do lead atualizado.');
      } catch (err) {
        showToast(err.message || 'Erro ao atualizar status do lead.', 'error');
        await carregarPainelSuperAdmin();
      }
    }

    document.getElementById('formCreateAcademy')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btnCreateAcademy');
      btn.disabled = true;
      btn.textContent = 'Cadastrando...';

      const academyName = document.getElementById('acadName').value.trim();
      const ownerName = document.getElementById('ownerName').value.trim();
      const ownerEmail = document.getElementById('ownerEmail').value.trim();
      const ownerPhone = document.getElementById('ownerPhone')?.value.trim() || '';
      const password = document.getElementById('ownerPassword').value;
      const plan = document.getElementById('acadPlan').value;
      const cidade = document.getElementById('acadCidade')?.value.trim() || '';
      const uf = document.getElementById('acadUf')?.value || '';

      try {
        await reqSa('/api/superadmin/academies', 'POST', { academyName, ownerName, ownerEmail, ownerPhone, password, plan, cidade, uf });
        e.target.reset();
        showToast(`Empresa "${academyName}" e login do gestor criados com sucesso.`);
        await carregarPainelSuperAdmin();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Criar empresa e login';
      }
    });

    async function alterarStatusAcad(id, status) {
      try {
        await reqSa(`/api/superadmin/academies/${encodeURIComponent(id)}`, 'PUT', { status });
        showToast(`Status alterado para ${status}.`);
        await carregarPainelSuperAdmin();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }

    async function excluirAcad(id, name) {
      if (!(await FGAcoes.confirmar(`Excluir a empresa "${name}"? Esta ação não pode ser desfeita.`))) return;
      try {
        await reqSa(`/api/superadmin/academies/${encodeURIComponent(id)}`, 'DELETE');
        showToast('Empresa excluída.');
        await carregarPainelSuperAdmin();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }

    window.onload = () => {
      const hoje = new Date();
      const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
      const saDespMes = document.getElementById('saDespMes');
      if (saDespMes && !saDespMes.value) saDespMes.value = mesAtual;

      renderPlanosSaas();
      renderTabelaDespesasSa();
      carregarPainelSuperAdmin();
    };
