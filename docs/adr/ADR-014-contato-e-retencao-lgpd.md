---
numero: 14
titulo: Contato de Privacidade, Status "Aguardando retorno" e Retenção de 12 Meses
status: Aprovado
data: 2026-11-30
autores: ["founder", "privacy-compliance"]
aplica_a: ["backend/captacao-validation.js", "frontend/public/index.html", "frontend/public/lead-bot.js", "frontend/public/lead-bot-aluno.js", "frontend/public/admin-leads.js", "frontend/public/superadmin-leads.js", "frontend/public/superadmin-page.js", "test/retencao-lgpd.test.js"]
tags: ["lgpd", "privacidade", "leads", "retencao"]
---

# ADR-014: Contato de Privacidade, Status "Aguardando retorno" e Retenção de 12 Meses

> A parte de contato (e-mail na landing) foi substituída pelo ADR-017.

## Decisão (Y-Statement)

No contexto de captação de leads na LP e nos dois chats (donos de academia e alunos), que coletam nome, WhatsApp, e-mail e cidade, enfrentando a exigência da LGPD de oferecer ao titular um canal de contato e de guardar o dado só pelo tempo necessário, decidimos por publicar o e-mail pessoal do fundador como contato de privacidade (em texto, sem link `mailto:`), criar o status `aguardando_retorno` ("Aguardando retorno") para o lead que não virou cliente e guardar esses leads por até 12 meses antes de excluí-los, para alcançar um canal claro e um prazo declarado sem criar contato automático, aceitando que, nesta versão, a exclusão a pedido e a limpeza dos 12 meses são manuais.

## Contexto

Decisões do fundador em 2026-11-30:

- "O cliente solicita a remoção de dados e nós efetuamos." O pedido chega pelo formulário "Meus dados (LGPD)" ou pelo e-mail. Quem exclui é o superadmin (leads de donos e de alunos) ou o dono (alunos da própria academia), pelas rotas `DELETE` que já existem.
- Os CTAs "Agendar demonstração grátis" e "Atendimento com Consultor" ficam como estão. A automação do contato fica para a próxima versão.
- O lead fica guardado até virar cliente. Se não virar, recebe o status "Aguardando retorno" e é guardado por até 12 meses.

### Por que o e-mail aparece sem `mailto:`

O teste `proteção` em `test/leads.test.js` proíbe que a LP e os chats iniciem contato (`wa.me`, `tel:`, `mailto:`, redirecionamentos). A regra do fundador é que o sistema só registra o lead no funil. O e-mail aparece em texto, e quem escreve é o visitante. A proteção não foi afrouxada.

## Consequências

### Positivas

- O titular tem dois canais declarados: o formulário "Meus dados (LGPD)" e o e-mail.
- O prazo de retenção está escrito na LP, no rodapé e nos textos de consentimento dos dois chats.
- Os status válidos passam a ser `novo`, `em_contato`, `aguardando_retorno`, `matriculado` e `descartado`. A coluna `status` é `text` sem `CHECK`, então **não há SQL novo** e os dados já gravados continuam válidos.
- O rótulo do status no superadmin vem de um mapa legível. Antes, `.replace('_', ' ')` trocava só o primeiro sublinhado.

### Negativas

- A limpeza dos 12 meses depende de alguém lembrar. Rotina manual até existir automação: uma vez por mês, o superadmin exclui os leads com status `aguardando_retorno` ou `descartado` criados há mais de 12 meses (`criado_em` em `leads_alunos`; data de criação na tabela de leads de donos).
- O e-mail pessoal do fundador fica público na LP, sujeito a spam.
- Nota posterior: a rotina manual acima deixou de ser a única via; agora existe o script `scripts/purgar-retencao.js`, que aplica a purga de 12 meses. A decisão original acima permanece como registrada.

### Neutras/Riscos Mitigados

- Não há contato automático novo: a proteção contra `mailto:` continua valendo e coberta por teste.
- Próxima versão (exige TearForm): limpeza automática dos 12 meses, aviso de leads vencidos no painel e, se o fundador quiser, um e-mail dedicado de privacidade no lugar do pessoal.
