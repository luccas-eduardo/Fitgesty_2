/*
  FitGesty — superadmin-empresas.js (Onda 10 — B8: Empresas cadastradas limpas + painel Dados + telefone)
  Carregado antes de superadmin-page.js em superadmin.html.
*/
(function (global) {
  'use strict';

  const UFS_BRASIL = [
    'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
    'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
    'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'
  ];

  let prevFocusDrawer = null;
  let academyAbertaId = null;
  let academiasAtuais = [];
  let ctxAtual = null;

  function buildUfOptionsHtml(selectedUf) {
    const atual = String(selectedUf || '').toUpperCase();
    return '<option value="">UF</option>' + UFS_BRASIL.map(uf =>
      `<option value="${uf}" ${atual === uf ? 'selected' : ''}>${uf}</option>`
    ).join('');
  }

  function formatarTelefoneExibicao(fone) {
    const digits = String(fone || '').replace(/\D/g, '');
    if (!digits) return 'Não informado';
    if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
    if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return String(fone).trim();
  }

  function fecharDrawerDados() {
    const drawer = document.getElementById('drawerDadosEmpresa');
    const backdrop = document.getElementById('drawerDadosBackdrop');
    if (drawer) drawer.hidden = true;
    if (backdrop) backdrop.hidden = true;
    academyAbertaId = null;
    if (prevFocusDrawer && typeof prevFocusDrawer.focus === 'function') prevFocusDrawer.focus();
    prevFocusDrawer = null;
  }

  function abrirDrawerDados(id, triggerEl) {
    const acad = academiasAtuais.find(a => String(a.id) === String(id));
    if (!acad) return;
    academyAbertaId = acad.id;
    prevFocusDrawer = triggerEl || document.activeElement;

    document.getElementById('saDadosNome').textContent = acad.name || 'Empresa';
    document.getElementById('saDadosId').textContent = acad.id || '—';
    document.getElementById('saDadosGestor').textContent = acad.ownerName || acad.owner_name || 'Gestor';
    document.getElementById('saDadosEmail').textContent = acad.ownerEmail || acad.owner_email || '—';
    const rawFone = acad.ownerPhone || acad.owner_phone || '';
    document.getElementById('saDadosFoneAtual').textContent = formatarTelefoneExibicao(rawFone);
    const input = document.getElementById('saDadosTelefone');
    if (input) input.value = rawFone ? formatarTelefoneExibicao(rawFone) : '';

    const drawer = document.getElementById('drawerDadosEmpresa');
    const backdrop = document.getElementById('drawerDadosBackdrop');
    if (backdrop) backdrop.hidden = false;
    if (drawer) {
      drawer.hidden = false;
      const foco = document.getElementById('btnFecharDrawerDados') || drawer;
      foco.focus();
    }
  }

  function renderEmpresas(academies, ctx) {
    academiasAtuais = Array.isArray(academies) ? academies : [];
    ctxAtual = ctx || ctxAtual;
    const escapeHtml = (ctxAtual && ctxAtual.escapeHtml) || (v => String(v || ''));

    const q = (document.getElementById('buscaSaAcad')?.value || '').toLowerCase();
    const planoF = document.getElementById('saFiltroPlano')?.value || '';
    const statusF = document.getElementById('saFiltroStatus')?.value || '';
    const filtradas = academiasAtuais.filter(a =>
      (!planoF || a.plan === planoF) && (!statusF || a.status === statusF) && (
        !q ||
        String(a.name || '').toLowerCase().includes(q) ||
        String(a.ownerEmail || a.owner_email || '').toLowerCase().includes(q) ||
        String(a.ownerName || a.owner_name || '').toLowerCase().includes(q) ||
        String(a.cidade || '').toLowerCase().includes(q)
      )
    );

    const totalEl = document.getElementById('saTotalAcad');
    const badgeEl = document.getElementById('saBadgeAcademies');
    const ativasEl = document.getElementById('saAtivasAcad');
    if (totalEl) totalEl.textContent = academiasAtuais.length;
    if (badgeEl) badgeEl.textContent = academiasAtuais.length;
    if (ativasEl) ativasEl.textContent = academiasAtuais.filter(a => a.status === 'Ativa').length;

    const tb = document.getElementById('tableSaAcademies');
    if (!tb) return;
    tb.innerHTML = filtradas.length === 0
      ? '<tr><td colspan="5" class="fg-captacao-empty">Nenhuma empresa encontrada.</td></tr>'
      : filtradas.map(a => `
        <tr data-acad-row="${escapeHtml(a.id)}">
          <td><strong>${escapeHtml(a.name)}</strong></td>
          <td>
            <div class="fg-sa-loc-inline">
              <input type="text" class="fg-input fg-sa-city-input" aria-label="Cidade de ${escapeHtml(a.name)}" maxlength="80" placeholder="Cidade" value="${escapeHtml(a.cidade || '')}">
              <select class="fg-select fg-sa-uf-select" aria-label="UF de ${escapeHtml(a.name)}">${buildUfOptionsHtml(a.uf)}</select>
              <button type="button" class="fg-btn fg-btn-outline fg-sa-loc-btn" data-save-loc-id="${escapeHtml(a.id)}">Salvar</button>
            </div>
          </td>
          <td>
            <select class="fg-u-36 fg-select fg-sa-plan-select" aria-label="Plano de ${escapeHtml(a.name)}" data-plan-id="${escapeHtml(a.id)}">
              <option value="Starter" ${a.plan === 'Starter' ? 'selected' : ''}>Starter (1 unidade)</option>
              <option value="Pro" ${a.plan === 'Pro' ? 'selected' : ''}>Pro (Completo)</option>
              <option value="Enterprise" ${a.plan === 'Enterprise' ? 'selected' : ''}>Enterprise Multi-Unidade</option>
              ${['Starter', 'Pro', 'Enterprise'].includes(a.plan) ? '' : `<option value="${escapeHtml(a.plan || '')}" selected>${escapeHtml(a.plan || 'Sem plano')} (atual)</option>`}
            </select>
          </td>
          <td>
            <select class="fg-u-37 fg-select" data-acao-change="alterarStatusAcad" data-arg="${escapeHtml(a.id)}">
              <option value="Ativa" ${a.status === 'Ativa' ? 'selected' : ''}>Ativa</option>
              <option value="Suspensa" ${a.status === 'Suspensa' ? 'selected' : ''}>Suspensa</option>
            </select>
          </td>
          <td>
            <div class="fg-acoes">
              <button type="button" class="fg-btn fg-btn-outline" data-dados-id="${escapeHtml(a.id)}">Dados</button>
              <button type="button" class="fg-btn fg-btn-outline" data-int-id="${escapeHtml(a.id)}">Interessados</button>
              <button type="button" class="fg-btn fg-btn-danger" data-acao="excluirAcad" data-arg="${escapeHtml(a.id)}" data-arg2="${escapeHtml(a.name)}">Excluir</button>
            </div>
          </td>
        </tr>
      `).join('');
  }

  function bindEventos(ctx) {
    ctxAtual = ctx;

    document.getElementById('tableSaAcademies')?.addEventListener('click', async (e) => {
      const btnDados = e.target?.closest?.('[data-dados-id]');
      if (btnDados) {
        abrirDrawerDados(btnDados.getAttribute('data-dados-id'), btnDados);
        return;
      }
      const btnLoc = e.target?.closest?.('[data-save-loc-id]');
      if (!btnLoc) return;
      const id = btnLoc.getAttribute('data-save-loc-id');
      const row = btnLoc.closest('tr');
      const cidade = row?.querySelector('.fg-sa-city-input')?.value.trim() || '';
      const uf = row?.querySelector('.fg-sa-uf-select')?.value || '';
      btnLoc.disabled = true;
      try {
        await ctx.reqSa(`/api/superadmin/academies/${encodeURIComponent(id)}`, 'PUT', { cidade, uf });
        ctx.showToast('Cidade e UF atualizadas.');
        await ctx.reload();
      } catch (err) {
        ctx.showToast(err.message || 'Erro ao atualizar localização.', 'error');
      } finally {
        btnLoc.disabled = false;
      }
    });

    document.getElementById('tableSaAcademies')?.addEventListener('change', async (e) => {
      const sel = e.target?.closest?.('.fg-sa-plan-select');
      if (!sel) return;
      const id = sel.getAttribute('data-plan-id');
      const plano = sel.value;
      sel.disabled = true;
      try {
        await ctx.reqSa(`/api/superadmin/academies/${encodeURIComponent(id)}`, 'PUT', { plan: plano });
        ctx.showToast(`Plano alterado para ${plano}. O funil de captação de alunos segue o novo plano.`);
      } catch (err) {
        ctx.showToast(err.message || 'Erro ao trocar o plano.', 'error');
      } finally {
        sel.disabled = false;
        await ctx.reload();
      }
    });

    document.getElementById('btnFecharDrawerDados')?.addEventListener('click', fecharDrawerDados);
    document.getElementById('drawerDadosBackdrop')?.addEventListener('click', fecharDrawerDados);

    document.getElementById('btnCopiarSaAcadId')?.addEventListener('click', async () => {
      const texto = document.getElementById('saDadosId')?.textContent || '';
      if (!texto || texto === '—') return;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(texto);
        }
        ctx.showToast('ID copiado.');
      } catch (_) {
        ctx.showToast('Não foi possível copiar automaticamente.', 'error');
      }
    });

    document.getElementById('formSaDadosTelefone')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!academyAbertaId) return;
      const btn = document.getElementById('btnSalvarSaTelefone');
      const ownerPhone = document.getElementById('saDadosTelefone')?.value.trim() || '';
      if (btn) btn.disabled = true;
      try {
        const atualizada = await ctx.reqSa(
          `/api/superadmin/academies/${encodeURIComponent(academyAbertaId)}`,
          'PUT',
          { ownerPhone }
        );
        const foneSalvo = atualizada.owner_phone || '';
        document.getElementById('saDadosFoneAtual').textContent = formatarTelefoneExibicao(foneSalvo);
        ctx.showToast('Telefone atualizado.');
        await ctx.reload();
      } catch (err) {
        ctx.showToast(err.message || 'Erro ao salvar telefone.', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.addEventListener('keydown', (e) => {
      const drawer = document.getElementById('drawerDadosEmpresa');
      if (!drawer || drawer.hidden) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        fecharDrawerDados();
        return;
      }
      if (e.key === 'Tab') {
        const foco = drawer.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])');
        if (!foco.length) return;
        const prim = foco[0];
        const ult = foco[foco.length - 1];
        if (e.shiftKey && document.activeElement === prim) { e.preventDefault(); ult.focus(); }
        else if (!e.shiftKey && document.activeElement === ult) { e.preventDefault(); prim.focus(); }
      }
    });
  }

  global.FGSuperAdminEmpresas = { render: renderEmpresas, bind: bindEventos, fecharDrawer: fecharDrawerDados };
})(window);
