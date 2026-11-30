#!/usr/bin/env node
/*
  Retenção LGPD (12 meses, ADR-014): apaga leads de donos e de alunos com status
  aguardando_retorno ou descartado, e pedidos de privacidade concluídos ou descartados,
  criados há mais de 12 meses. Sem --executar, apenas conta e imprime.
  Uso: node scripts/purgar-retencao.js [--executar]
  Requer SUPABASE_URL e SUPABASE_KEY (ou FITGESTY_LOCAL_DB=1).
*/
const { exigirConfiguracao, purgarRetencao } = require('../backend/db-lgpd');

async function main(argv = process.argv.slice(2)) {
  const executar = argv.includes('--executar');
  exigirConfiguracao(process.env);
  const r = await purgarRetencao({ executar });
  const verbo = executar ? 'apagados' : 'a apagar (simulação; use --executar)';
  console.log(`Leads (donos e alunos) ${verbo}: ${r.leads}`);
  console.log(`Pedidos de privacidade ${verbo}: ${r.pedidos}`);
  return r;
}

if (require.main === module) {
  main().catch((err) => { console.error(`Falha: ${err.message}`); process.exit(1); });
}

module.exports = { main };
