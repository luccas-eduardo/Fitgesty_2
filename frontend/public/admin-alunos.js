/* FitGesty — admin-alunos.js (Planos com duração em dias, alunos e vencimentos).
   Faz parte do painel admin: carregar depois de admin-core.js (escopo global compartilhado). */

// ── 1. PLANOS COM DURAÇÃO EM DIAS & CÁLCULO DE VENCIMENTO ───────────────────


function obterVencimentoAluno(m) {
  const bruto = m.planEndDate || m.vencimento || m.data_vencimento;
  if (bruto) return String(bruto).slice(0, 10);

  const planoObj = statePlanos.find(p => p.nome === m.plan) || statePlanos[0];
  const dias = Number(planoObj?.dias || 30);
  const baseSrc = m.createdAt || m.created_at;
  const base = baseSrc ? new Date(baseSrc) : new Date();
  base.setDate(base.getDate() + dias);
  return base.toISOString().slice(0, 10);
}

function atualizarDataVencimentoPorPlano() {
  const sel = document.getElementById('memPlan');
  const inpVenc = document.getElementById('memVencimento');
  if (!sel || !inpVenc) return;

  const planoObj = statePlanos.find(p => p.nome === sel.value) || statePlanos[0];
  const dias = Number(planoObj?.dias || 30);

  const dt = new Date();
  dt.setDate(dt.getDate() + dias);
  inpVenc.value = dt.toISOString().slice(0, 10);
}

function renderPlanos() {
  const sel = document.getElementById('memPlan');
  if (sel) {
    const prev = sel.value;
    sel.innerHTML = statePlanos
      .map(p => `<option value="${escapeHtml(p.nome)}">${escapeHtml(p.nome)} (${formatBRL(p.preco)} • ${Number(p.dias || 30)} dias)</option>`)
      .join('');
    if (prev && statePlanos.some(p => p.nome === prev)) sel.value = prev;
    atualizarDataVencimentoPorPlano();
  }

  const editor = document.getElementById('listaPlanosEditor');
  if (editor) {
    editor.innerHTML = statePlanos.map((p, idx) => `
      <div class="fg-u-01">
        <div class="fg-u-02">
          <label class="fg-u-03">Nome do plano</label>
          ${statePlanos.length > 1 ? `<button type="button" data-acao="removerPlanoAdmin" data-arg="${idx}" class="fg-btn fg-btn-danger">Excluir</button>` : ''}
        </div>
        <input type="text" class="fg-input plano-nome-input" data-idx="${idx}" value="${escapeHtml(p.nome)}">
        <div class="fg-u-05">
          <div>
            <label class="fg-u-06">Valor (R$)</label>
            <input type="number" step="0.01" class="fg-input plano-preco-input" data-idx="${idx}" value="${Number(p.preco || 0)}">
          </div>
          <div>
            <label class="fg-u-06">Duração (dias)</label>
            <input type="number" min="1" class="fg-input plano-dias-input" data-idx="${idx}" value="${Number(p.dias || 30)}">
          </div>
        </div>
      </div>
    `).join('');
  }
}

function removerPlanoAdmin(idx) {
  statePlanos.splice(idx, 1);
  salvarPlanosNoServidor().catch(mostrarErroPlanos);
  renderPlanos();
  showToast('Plano removido.');
}

async function salvarListaPlanos() {
  document.querySelectorAll('.plano-nome-input').forEach(inp => {
    const idx = Number(inp.getAttribute('data-idx'));
    if (statePlanos[idx]) statePlanos[idx].nome = inp.value.trim() || statePlanos[idx].nome;
  });
  document.querySelectorAll('.plano-preco-input').forEach(inp => {
    const idx = Number(inp.getAttribute('data-idx'));
    if (statePlanos[idx]) statePlanos[idx].preco = Number(inp.value || 0);
  });
  document.querySelectorAll('.plano-dias-input').forEach(inp => {
    const idx = Number(inp.getAttribute('data-idx'));
    if (statePlanos[idx]) statePlanos[idx].dias = Math.max(1, Number(inp.value || 30));
  });

  try {
    await salvarPlanosNoServidor();
    renderPlanos();
    renderTabelaVencimentos();
    showToast('Planos, valores e durações salvos!');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

document.getElementById('formNovoPlano')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const nome = document.getElementById('novoPlanoNome').value.trim();
  const preco = Number(document.getElementById('novoPlanoPreco').value || 0);
  const dias = Math.max(1, Number(document.getElementById('novoPlanoDias')?.value || 30));
  if (!nome) return;
  statePlanos.push({ id: `p_${Date.now()}`, nome, preco, dias });
  salvarPlanosNoServidor().catch(mostrarErroPlanos);
  e.target.reset();
  const diasInp = document.getElementById('novoPlanoDias');
  if (diasInp) diasInp.value = '30';
  renderPlanos();
  showToast(`Plano "${nome}" (${dias} dias) criado.`);
});

// ── 2. ALUNOS & ANÁLISE DE VENCIMENTOS ──────────────────────────────────────
function classificarPrazoAluno(m) {
  const vencIso = obterVencimentoAluno(m);
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const dtVenc = new Date(`${vencIso}T00:00:00`);
  const diffDias = Math.round((dtVenc - hoje) / (1000 * 60 * 60 * 24));
  const dataFmt = vencIso.split('-').reverse().join('/');

  if (diffDias < 0) {
    return { categoria: 'vencidos', diffDias, dataFmt, badge: 'red', texto: `Vencido há ${Math.abs(diffDias)} dia(s)` };
  }
  if (diffDias <= 7) {
    return {
      categoria: 'vencendo',
      diffDias,
      dataFmt,
      badge: 'yellow',
      texto: diffDias === 0 ? 'Vence hoje!' : `Vence em ${diffDias} dia(s)`
    };
  }
  return { categoria: 'em_dia', diffDias, dataFmt, badge: 'green', texto: `Em dia (${diffDias} dias)` };
}

function renderTabelaAlunos() {
  const busca = (document.getElementById('buscaAlunoInput')?.value || '').toLowerCase();
  const filtroStatus = document.getElementById('filtroStatusAluno')?.value || '';

  const filtrados = stateMembers.filter(m => {
    const matchBusca = !busca ||
      String(m.name || '').toLowerCase().includes(busca) ||
      String(m.email || '').toLowerCase().includes(busca) ||
      String(m.phone || '').toLowerCase().includes(busca);
    const matchStatus = !filtroStatus || m.status === filtroStatus;
    return matchBusca && matchStatus;
  });

  const ativos = stateMembers.filter(m => m.status === 'Ativo').length;
  const pendentes = stateMembers.filter(m => m.status === 'Pendente').length;
  const total = stateMembers.length;
  const pct = total > 0 ? Math.round((ativos / total) * 100) : 0;

  setTxt('navBadgeAlunos', total);
  setTxt('metric-alunos', ativos);
  setTxt('metric-alunos-total', `de ${total} alunos cadastrados`);
  setTxt('kpiAlunosTotalCard', total);
  setTxt('kpiAlunosAtivosCard', ativos);
  setTxt('kpiAlunosPctCard', `${pct}% dos alunos cadastrados`);
  setTxt('kpiAlunosEmDiaCard', ativos);
  setTxt('kpiAlunosPendenciaCard', pendentes > 0 ? `${pendentes} pendente(s)` : 'Nenhuma pendência financeira');
  setTxt('kpiInadimplentesQtd', pendentes);
  setTxt('alunosContagemSub', `Mostrando ${filtrados.length} aluno(s)`);

  const pcdCount = stateMembers.filter(m => m.accessibilityNeeds && m.accessibilityNeeds !== 'Nenhuma informada').length;
  setTxt('metric-pcd', pcdCount);

  const tb = document.getElementById('tableMembers');
  if (!tb) return;

  tb.innerHTML = filtrados.length === 0
    ? '<tr><td colspan="7" class="fg-u-07">Nenhum aluno encontrado com essa busca. Limpe o campo para ver todos.</td></tr>'
    : filtrados.map(m => {
        const badgeClass = m.status === 'Ativo' ? 'green' : (m.status === 'Pendente' ? 'yellow' : 'red');
        const prazo = classificarPrazoAluno(m);
        return `<tr>
          <td><strong>${escapeHtml(m.name)}</strong><br><span class="fg-u-08">${escapeHtml(m.email)}</span></td>
          <td>${escapeHtml(m.phone || '—')}</td>
          <td><strong>${escapeHtml(m.plan || 'Mensal')}</strong><br><span class="fg-u-09">Vence: ${escapeHtml(prazo.dataFmt)}</span></td>
          <td><span class="fg-badge ${badgeClass}">${escapeHtml(m.status || 'Ativo')}</span></td>
          <td><span class="fg-badge ${prazo.badge}">${escapeHtml(prazo.texto)}</span></td>
          <td>${escapeHtml(m.accessibilityNeeds || 'Nenhuma')}</td>
          <td>
            <div class="fg-acoes">
              <button type="button" class="fg-btn fg-btn-outline" data-acao="abrirEditarAluno" data-arg="${escapeHtml(m.id)}">Editar</button>
              <button type="button" class="fg-btn fg-btn-danger" data-acao="excluirAluno" data-arg="${escapeHtml(m.id)}">Excluir</button>
            </div>
          </td>
        </tr>`;
      }).join('');
}

document.getElementById('formMember')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const emailVal = document.getElementById('memEmail').value.trim();
  const vencimentoVal = document.getElementById('memVencimento')?.value || '';

  const payload = {
    name: document.getElementById('memName').value.trim(),
    email: emailVal,
    password: document.getElementById('memPassword').value.trim(),
    phone: document.getElementById('memPhone').value.trim(),
    plan: document.getElementById('memPlan').value,
    planEndDate: vencimentoVal,
    vencimento: vencimentoVal,
    status: document.getElementById('memStatus').value,
    accessibilityNeeds: document.getElementById('memAccess').value.trim(),
    accessibilityConsent: document.getElementById('memAccessConsent').checked
  };

  const campoAcess = document.getElementById('memAccess');
  let erroAcess = document.getElementById('err-memAccess');
  if (!erroAcess) {
    erroAcess = document.createElement('span');
    erroAcess.id = 'err-memAccess';
    erroAcess.className = 'fg-field-error';
    erroAcess.setAttribute('aria-live', 'polite');
    campoAcess.parentNode.appendChild(erroAcess);
  }
  erroAcess.textContent = '';
  campoAcess.removeAttribute('aria-invalid');
  if (payload.accessibilityNeeds && !payload.accessibilityConsent) {
    erroAcess.textContent = 'Marque a autorização para registrar a acessibilidade, ou deixe o campo em branco.';
    campoAcess.setAttribute('aria-invalid', 'true');
    campoAcess.focus();
    return;
  }

  try {
    const criado = await reqAdmin('/api/members', 'POST', payload);
    e.target.reset();
    atualizarDataVencimentoPorPlano();
    showToast('Aluno cadastrado com prazo de vencimento definido!');
    await carregarTudo();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function excluirAluno(id) {
  if (!(await FGAcoes.confirmar('Excluir este aluno? Esta ação não pode ser desfeita.'))) return;
  try {
    await reqAdmin(`/api/members/${encodeURIComponent(id)}`, 'DELETE');
    showToast('Aluno removido.');
    await carregarTudo();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderTabelaVencimentos() {
  const filtro = document.getElementById('filtroVencimentoSelect')?.value || 'todos';
  const analisados = stateMembers.map(m => ({ ...m, prazo: classificarPrazoAluno(m) }));

  const vencidos = analisados.filter(a => a.prazo.categoria === 'vencidos');
  const vencendo = analisados.filter(a => a.prazo.categoria === 'vencendo');
  const emDia = analisados.filter(a => a.prazo.categoria === 'em_dia');

  setTxt('kpiPlanosVencidos', vencidos.length);
  setTxt('kpiPlanosVencendo', vencendo.length);
  setTxt('kpiPlanosEmDia', emDia.length);
  setTxt('navBadgeVencidos', vencidos.length + vencendo.length);

  let lista = analisados.sort((a, b) => a.prazo.diffDias - b.prazo.diffDias);
  if (filtro !== 'todos') {
    lista = lista.filter(a => a.prazo.categoria === filtro);
  }

  const tb = document.getElementById('tableVencimentos');
  if (!tb) return;

  tb.innerHTML = lista.length === 0
    ? '<tr><td colspan="5" class="fg-u-07">Nenhum aluno neste filtro. Escolha outro status ou mês.</td></tr>'
    : lista.map(a => {
        const planoObj = statePlanos.find(p => p.nome === a.plan) || statePlanos[0];
        const diasRenovar = Number(planoObj?.dias || 30);
        return `<tr>
          <td><strong>${escapeHtml(a.name)}</strong><br><span class="fg-u-08">${escapeHtml(a.phone || a.email || '')}</span></td>
          <td>${escapeHtml(a.plan || 'Mensal')} (${diasRenovar} dias)</td>
          <td><strong>${escapeHtml(a.prazo.dataFmt)}</strong></td>
          <td><span class="fg-badge ${a.prazo.badge}">${escapeHtml(a.prazo.texto)}</span></td>
          <td>
            <button type="button" class="fg-u-11 fg-btn fg-btn-primary" data-acao="renovarPlanoAluno" data-arg="${escapeHtml(a.id)}" data-arg2="${escapeHtml(a.email || '')}" data-arg3="${diasRenovar}">
              Renovar (+${diasRenovar}d)
            </button>
          </td>
        </tr>`;
      }).join('');
}

async function renovarPlanoAluno(id, email, dias) {
  const base = new Date();
  base.setDate(base.getDate() + Number(dias || 30));
  const novoVenc = base.toISOString().slice(0, 10);
  try {
    await reqAdmin(`/api/members/${encodeURIComponent(id)}`, 'PUT', { status: 'Ativo', planEndDate: novoVenc });
    showToast(`Plano renovado até ${novoVenc.split('-').reverse().join('/')}!`);
    await carregarTudo();
  } catch (err) {
    showToast(err.message || 'Não foi possível renovar o plano agora.', 'error');
  }
}

// ── Planos e vencimentos do dono: guardados no servidor ─────────────────────
async function salvarPlanosNoServidor() {
  await reqAdmin('/api/financeiro', 'PUT', {
    planos: statePlanos.map(p => ({
      id: p.id,
      nome: p.nome,
      preco: Number(p.preco) || 0,
      dias: Math.max(1, Math.round(Number(p.dias) || 30))
    }))
  });
}

function mostrarErroPlanos(err) {
  showToast(err.message || 'Não foi possível salvar os planos. Os valores foram recarregados do servidor.', 'error');
  carregarTudo();
}

// Uma única vez por computador: envia ao servidor o que estava guardado no navegador (planos e vencimentos).
async function migrarDadosLocaisDoDono(membros) {
  let planosLocais = null;
  let mapaLocal = null;
  try { planosLocais = JSON.parse(localStorage.getItem(PLANOS_ADMIN_KEY()) || 'null'); } catch (_) { planosLocais = null; }
  try { mapaLocal = JSON.parse(localStorage.getItem(VENCIMENTOS_ALUNOS_KEY()) || 'null'); } catch (_) { mapaLocal = null; }
  if (!planosLocais && !mapaLocal) return;
  try {
    if (Array.isArray(planosLocais) && planosLocais.length) {
      statePlanos = planosLocais.map(p => ({
        id: String(p.id || `p_${Date.now()}`),
        nome: String(p.nome || 'Plano'),
        preco: Number(p.preco) || 0,
        dias: Math.max(1, Math.round(Number(p.dias) || 30))
      }));
      await salvarPlanosNoServidor();
    }
    if (mapaLocal && typeof mapaLocal === 'object') {
      for (const m of membros) {
        const data = mapaLocal[String(m.id)] || mapaLocal[String(m.email || '').toLowerCase()];
        if (data && !m.planEndDate) {
          await reqAdmin(`/api/members/${encodeURIComponent(m.id)}`, 'PUT', { planEndDate: String(data).slice(0, 10) });
        }
      }
    }
    localStorage.removeItem(PLANOS_ADMIN_KEY());
    localStorage.removeItem(VENCIMENTOS_ALUNOS_KEY());
  } catch (err) {
    showToast('Não foi possível enviar os dados guardados neste computador. Eles foram mantidos para tentar de novo.', 'error');
  }
}

// Ações da interface: delegação FGAcoes (sem handlers inline).
(typeof FGAcoes !== 'undefined') && FGAcoes.registrar({ removerPlanoAdmin: (el) => removerPlanoAdmin(Number(el.dataset.arg)), excluirAluno: (el) => excluirAluno(el.dataset.arg), renovarPlanoAluno: (el) => renovarPlanoAluno(el.dataset.arg, el.dataset.arg2, Number(el.dataset.arg3)) });
