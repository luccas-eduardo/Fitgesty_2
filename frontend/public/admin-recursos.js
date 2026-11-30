/* FitGesty — admin-recursos.js (Equipamentos, financeiro, gráfico SVG e despesas).
   Faz parte do painel admin: carregar depois de admin-core.js (escopo global compartilhado). */

// ── 3. EQUIPAMENTOS E SALAS ─────────────────────────────────────────────────
function renderEquipamentos() {
  setTxt('navBadgeEquip', stateEquipamentos.length);
  setTxt('equipBannerCount', `${stateEquipamentos.length} recursos cadastrados`);

  const tb = document.getElementById('tableEquipamentos');
  if (!tb) return;

  tb.innerHTML = stateEquipamentos.length === 0
    ? '<tr><td colspan="6" class="fg-u-07">Nenhum espaço ou equipamento cadastrado. Cadastre salas e aparelhos para acompanhar o inventário.</td></tr>'
    : stateEquipamentos.map(eq => {
        const nomeEq = eq.nome || eq.name || 'Recurso';
        const catEq = eq.categoria || eq.category || 'Geral';
        const qtdEq = eq.quantidade ?? eq.quantity ?? 1;
        const sitEq = eq.situacao || eq.status || 'Operacional';
        const obsEq = eq.observacao || eq.observacoes || eq.notes || '—';
        return `<tr>
          <td><strong>${escapeHtml(nomeEq)}</strong></td>
          <td>${escapeHtml(catEq)}</td>
          <td>${Number(qtdEq)}</td>
          <td><span class="fg-badge ${sitEq === 'Operacional' ? 'green' : 'yellow'}">${escapeHtml(sitEq)}</span></td>
          <td>${escapeHtml(obsEq)}</td>
          <td><button type="button" class="fg-btn fg-btn-danger" data-acao="excluirEquipamento" data-arg="${escapeHtml(eq.id)}">Excluir</button></td>
        </tr>`;
      }).join('');
}

document.getElementById('formNovoEquipamento')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const nomeVal = document.getElementById('eqNome').value.trim();
  const catVal = document.getElementById('eqCategoria').value;
  const qtdVal = Number(document.getElementById('eqQuantidade').value || 1);
  const sitVal = document.getElementById('eqSituacao').value;
  const obsVal = document.getElementById('eqObs').value.trim();

  try {
    await reqAdmin('/api/equipamentos', 'POST', {
      nome: nomeVal,
      name: nomeVal,
      categoria: catVal,
      category: catVal,
      quantidade: qtdVal,
      quantity: qtdVal,
      situacao: sitVal,
      status: sitVal,
      observacao: obsVal,
      observacoes: obsVal
    });
    e.target.reset();
    document.getElementById('eqQuantidade').value = '1';
    showToast('Equipamento/sala salvo!');
    await carregarTudo();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function excluirEquipamento(id) {
  try {
    await reqAdmin(`/api/equipamentos/${encodeURIComponent(id)}`, 'DELETE');
    showToast('Recurso removido.');
    await carregarTudo();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ── 4. FINANCEIRO, GRÁFICO SVG & DESPESAS ───────────────────────────────────
function renderGraficoFinanceiroSvg(meses = []) {
  const svg = document.getElementById('finChartSvg');
  if (!svg) return;

  if (!meses.length) {
    svg.innerHTML = '<text x="480" y="95" text-anchor="middle" fill="var(--fg-text-muted)" font-size="14">Sem dados financeiros para exibir no gráfico.</text>';
    return;
  }

  const maxVal = Math.max(100, ...meses.map(m => Math.max(Number(m.faturamento || m.receita || 0), Number(m.despesas || 0))));
  const slotW = 960 / meses.length;
  const barW = Math.min(34, slotW * 0.28);
  const baseH = 148;

  svg.innerHTML = meses.map((m, i) => {
    const rec = Number(m.faturamento || m.receita || 0);
    const desp = Number(m.despesas || 0);
    const hRec = Math.max(4, (rec / maxVal) * 125);
    const hDesp = Math.max(4, (desp / maxVal) * 125);
    const centerX = i * slotW + slotW / 2;
    const label = escapeHtml(m.mes || m.label || '');

    return `
      <g>
        <rect x="${centerX - barW - 3}" y="${baseH - hRec}" width="${barW}" height="${hRec}" rx="4" fill="var(--fg-primary)">
          <title>Receita: ${formatBRL(rec)}</title>
        </rect>
        <rect x="${centerX + 3}" y="${baseH - hDesp}" width="${barW}" height="${hDesp}" rx="4" fill="var(--fg-border-strong)">
          <title>Despesas: ${formatBRL(desp)}</title>
        </rect>
        <text x="${centerX}" y="172" text-anchor="middle" fill="var(--fg-text-muted)" font-size="12" font-weight="600">${label}</text>
      </g>
    `;
  }).join('');
}

function renderFinanceiro(fin = {}) {
  const faturamento = Number(fin.faturamentoAtual || 0);
  const despesas = Number(fin.despesasAtual || 0);
  const lucro = Number(fin.lucroLiquido || 0);
  const margem = fin.margem || '0.0';

  setTxt('kpiReceitaMes', formatBRL(faturamento));
  setTxt('resumoBoxReceita', formatBRL(faturamento));
  setTxt('resumoBoxDespesas', formatBRL(despesas));
  setTxt('resumoBoxLucro', formatBRL(lucro));
  setTxt('fin-faturamento', formatBRL(faturamento));
  setTxt('fin-despesas', formatBRL(despesas));
  setTxt('fin-lucro', formatBRL(lucro));
  setTxt('fin-margem', `Últimos 6 meses • Margem: ${margem}%`);

  if (fin.config && !(Array.isArray(fin.planos) && fin.planos.length)) {
    if (statePlanos[0]) statePlanos[0].preco = Number(fin.config.precoMensal ?? statePlanos[0].preco);
    if (statePlanos[1]) statePlanos[1].preco = Number(fin.config.precoEstudante ?? statePlanos[1].preco);
    if (statePlanos[2]) statePlanos[2].preco = Number(fin.config.precoPremium ?? statePlanos[2].preco);
    renderPlanos();
  }

  const meses = Array.isArray(fin.meses) ? fin.meses : [];
  renderGraficoFinanceiroSvg(meses);

  const tbDre = document.getElementById('tableDre6Meses');
  if (tbDre) {
    tbDre.innerHTML = meses.length === 0
      ? '<tr><td colspan="5" class="fg-u-07">Sem histórico consolidado ainda.</td></tr>'
      : meses.map(m => {
          const rec = Number(m.faturamento || m.receita || 0);
          const desp = Number(m.despesas || 0);
          const res = rec - desp;
          const mg = rec > 0 ? ((res / rec) * 100).toFixed(1) : '0.0';
          return `<tr>
            <td><strong>${escapeHtml(m.mes || m.label || '')}</strong></td>
            <td>${formatBRL(rec)}</td>
            <td class="fg-u-15">${formatBRL(desp)}</td>
            <td class="fg-resultado-${res >= 0 ? 'positivo' : 'negativo'}">${formatBRL(res)}</td>
            <td>${mg}%</td>
          </tr>`;
        }).join('');
  }
}

function extrairMesDespesa(d) {
  const bruto = d.mes || d.mes_referencia || d.mesRef || d.competencia || (d.data ? String(d.data).slice(0, 7) : '') || (d.created_at ? String(d.created_at).slice(0, 7) : '');
  return String(bruto).slice(0, 7);
}

function renderTabelaDespesas() {
  const filtroMes = document.getElementById('filtroMesDespesas')?.value || '';
  const filtradas = filtroMes
    ? stateDespesas.filter(d => extrairMesDespesa(d) === filtroMes)
    : stateDespesas;
  const total = filtradas.reduce((acc, d) => acc + Number(d.valor || 0), 0);

  setTxt('extratoDespesasResumo', `${filtradas.length} lançamento(s) • Total de ${formatBRL(total)}`);

  const tb = document.getElementById('tableDespesasLancadas');
  if (!tb) return;

  tb.innerHTML = filtradas.length === 0
    ? '<tr><td colspan="5" class="fg-u-07">Nenhuma despesa lançada. Registre aluguel, equipamentos e contas para ver o resultado.</td></tr>'
    : filtradas.map(d => {
        const mesStr = extrairMesDespesa(d) || '—';
        return `<tr>
          <td><strong>${escapeHtml(mesStr)}</strong></td>
          <td><span class="fg-badge blue">${escapeHtml(d.categoria || 'Outros')}</span></td>
          <td>${escapeHtml(d.descricao || '')}</td>
          <td class="fg-u-16">${formatBRL(d.valor)}</td>
          <td><button type="button" class="fg-btn fg-btn-danger" data-acao="excluirDespesa" data-arg="${escapeHtml(d.id)}">Excluir</button></td>
        </tr>`;
      }).join('');
}

document.getElementById('formNovaDespesa')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const mesVal = document.getElementById('despMes').value;
  try {
    await reqAdmin('/api/despesas', 'POST', {
      mes: mesVal,
      mes_referencia: mesVal,
      categoria: document.getElementById('despCategoria').value,
      descricao: document.getElementById('despDescricao').value.trim(),
      valor: Number(document.getElementById('despValor').value)
    });
    e.target.reset();
    document.getElementById('despMes').value = mesVal;
    showToast('Despesa adicionada!');
    await carregarTudo();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function excluirDespesa(id) {
  try {
    await reqAdmin(`/api/despesas/${encodeURIComponent(id)}`, 'DELETE');
    showToast('Despesa excluída.');
    await carregarTudo();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// Ações da interface: delegação FGAcoes (sem handlers inline).
(typeof FGAcoes !== 'undefined') && FGAcoes.registrar({ excluirEquipamento: (el) => excluirEquipamento(el.dataset.arg), excluirDespesa: (el) => excluirDespesa(el.dataset.arg) });
