---
numero: 17
titulo: Canal de Privacidade em Página Própria com Contato vindo de Variável de Ambiente
status: Aprovado
data: 2026-11-30
autores: ["founder", "privacy-compliance", "backend-engineer"]
aplica_a: ["frontend/public/index.html", "frontend/public/privacidade.html", "frontend/public/privacidade.js", "frontend/public/landing.js", "frontend/public/landing.css", "backend/routes/public-routes.js", "docs/DEPLOY-RENDER.md", "test/privacidade-fluxo.test.js"]
tags: ["lgpd", "privacidade", "titular", "configuracao"]
---

# ADR-017: Canal de Privacidade em Página Própria com Contato vindo de Variável de Ambiente

## Decisão (Y-Statement)

No contexto de atendimento ao titular que pede acesso, correção ou exclusão dos seus dados na FitGesty, enfrentando o fato de que a landing exibia o e-mail pessoal do fundador no corpo da página e mantinha o formulário de pedido misturado ao conteúdo comercial, decidimos por retirar o e-mail pessoal da landing, oferecer no rodapé o link "Privacidade e seus dados (LGPD)" para a página pública `/privacidade.html` (que concentra a explicação dos direitos e o formulário, reaproveitando `POST /api/privacidade/pedidos`, a validação e o limite de tentativas existentes) e devolver na resposta de sucesso o campo `contato`, lido da variável de ambiente `PRIVACY_CONTACT_EMAIL` (ausente ou inválida significa sem e-mail, e a página mostra uma mensagem genérica), para alcançar um canal único, auditável e trocável sem alterar código nem expor dado pessoal, aceitando que o endereço depende da configuração do Render e que a caixa de e-mail precisa existir e ser monitorada pela equipe.

Este ADR substitui a parte de contato do ADR-014 (e-mail pessoal na landing). A retenção de 12 meses e o status "Aguardando retorno" do ADR-014 continuam valendo.

## Contexto

- O ADR-014 mostrava o e-mail do fundador em texto na seção "Seus dados, do seu jeito" e no rodapé da landing.
- A landing não inicia contato (sem `mailto:`, `wa.me` nem `tel:`), então o e-mail aparecia só como texto.
- Endereço escrito no código vira dado pessoal versionado e exige novo deploy para mudar.
- O endereço de teste definido pelo fundador é `mestre@fitgesty.com`, configurado só no ambiente.

## Consequências

### Positivas

- O e-mail pessoal do fundador deixa de existir em `frontend/` e `backend/` (verificado por teste).
- Landing mais enxuta: o formulário e seu script saíram de `index.html` e `landing.js`.
- O titular vê, após o envio, para quem o pedido foi encaminhado; a confirmação é anunciada por `aria-live` e recebe foco.
- Trocar o endereço de contato é só mudar `PRIVACY_CONTACT_EMAIL` no Render.
- O valor da variável é validado no servidor (formato de e-mail, até 160 caracteres), e a página insere o texto com `textContent`, nunca como HTML nem link.

### Negativas

- Sem a variável, o titular recebe só a mensagem genérica e não vê um endereço.
- Quem procura um e-mail na landing precisa dar um clique a mais até a página de privacidade.

### Neutras/Riscos Mitigados

- **Endereço exibido, não acionado:** aparece como texto, sem `mailto:`, preservando a regra de que a landing não inicia contato.
- **Abuso do formulário público:** o limite de tentativas por IP e a validação anteriores continuam valendo, e a rota não ganhou campos de entrada novos.
- **Valor malformado na variável:** tratado como ausente, sem vazar texto arbitrário na resposta.
- **Pedidos já gravados:** a tabela `pedidos_privacidade` não mudou, então não há migração.
