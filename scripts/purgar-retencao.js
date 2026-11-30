#!/usr/bin/env node
/*
  Retenção LGPD (12 meses): apaga leads e pedidos de privacidade concluídos ou descartados
  há mais de 12 meses. Sem --executar, apenas conta e imprime.
  Uso: node scripts/purgar-retencao.js [--executar]
  Requer SUPABASE_URL e SUPABASE_KEY (ou FITGESTY_LOCAL_DB=1).
*/
const { exigirConfiguracao, purgarRetencao } = require('../backend/db-lgpd');

async function main(argv = process.argv.slice(2)) {
  const executar = argv.includes('--executar');
  exigirConfiguracao(process.env);
  const r = await purgarRetencao({ executar });
  const verbo = executar ? 'apagados' : 'a apagar (simulação; use --executar)';
  console.log(`Leads ${verbo}: ${r.leads}`);
  console.log(`Pedidos de privacidade ${verbo}: ${r.pedidos}`);
  return r;
}

if (require.main === module) {
  main().catch((err) => { console.error(`Falha: ${err.message}`); process.exit(1); });
}

module.exports = { main };
