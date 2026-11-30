/*
  =============================================================================
  FitGesty — Pedidos de privacidade (LGPD): acesso, correção ou exclusão.
  Pedido feito pelo próprio titular dentro do sistema. Valida no servidor.
  =============================================================================
*/

const TIPOS_PEDIDO = ['acesso', 'correcao', 'exclusao'];
const PRIVACIDADE_STATUS = ['aberto', 'em_analise', 'concluido'];

function validatePedidoPrivacidade(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const nome = typeof p.nome === 'string' ? p.nome.trim() : '';
  if (nome.length < 2 || nome.length > 120) {
    return { error: 'Informe seu nome (de 2 a 120 caracteres).' };
  }
  const contato = typeof p.contato === 'string' ? p.contato.trim() : '';
  if (!contato || contato.length > 160) {
    return { error: 'Informe o WhatsApp ou o e-mail usado no cadastro.' };
  }
  const digitos = contato.replace(/\D/g, '');
  const ehEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contato);
  const ehTelefone = !/[a-zA-Z@]/.test(contato) && (digitos.length === 10 || digitos.length === 11);
  if (!ehEmail && !ehTelefone) {
    return { error: 'Contato inválido: informe um e-mail ou um WhatsApp com DDD.' };
  }
  if (!TIPOS_PEDIDO.includes(p.tipo)) {
    return { error: 'Escolha o tipo do pedido: acesso, correção ou exclusão.' };
  }
  const observacao = typeof p.observacao === 'string' ? p.observacao.trim() : '';
  if (observacao.length > 500) {
    return { error: 'A observação deve ter no máximo 500 caracteres.' };
  }
  return {
    value: {
      nome,
      contato: ehEmail ? contato.toLowerCase() : digitos,
      tipo: p.tipo,
      observacao: observacao || null
    }
  };
}

module.exports = { validatePedidoPrivacidade, TIPOS_PEDIDO, PRIVACIDADE_STATUS };
