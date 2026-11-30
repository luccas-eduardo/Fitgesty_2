---
numero: 18
titulo: Limitador de Tentativas em Memória sem Bloqueio Global e Risco Residual da Troca de E-mail
status: Aprovado
data: 2026-11-30
autores: ["founder", "architect", "security-auditor"]
aplica_a: ["backend/security.js", "backend/rate-limits.js", "backend/routes/public-routes.js", "backend/routes/crud-routes.js", "test/rate-limit-r3.test.js", "test/dados-r3.test.js"]
tags: ["seguranca", "rate-limit", "disponibilidade", "dos", "lgpd"]
---

# ADR-018: Limitador de Tentativas em Memória sem Bloqueio Global e Risco Residual da Troca de E-mail

## Decisão (Y-Statement)

No contexto de limitadores de tentativas (`createRateLimiter`) em instância única no Render e da proteção contra enumeração na troca de e-mail pelo painel administrativo, enfrentando a vulnerabilidade em que a saturação do `Map` (`maxKeys = 10000`) fazia `peek()`/`record()` bloquear qualquer chave nova (permitindo que ~334 IPs derrubassem o login de todos os usuários por 15 minutos) e a ausência de limite de tentativas por conta independentemente de IP, decidimos por não bloquear nem gravar chaves novas quando o mapa estiver saturado de chaves vivas, preservar integralmente as chaves já registradas sem evicção prematura, adicionar o limitador por conta (`loginAccountLimiter`, 20 falhas por e-mail em 15 minutos independentemente de IP, sem zerar no acerto), ler `X-Forwarded-For` a partir da direita (`chain[len - TRUST_PROXY]`) e limitar a troca de e-mail a 10 alterações por hora por administrador com mensagem única `409`, para alcançar a eliminação do bloqueio global por saturação de memória mantendo teto fixo de 10.000 entradas por mapa, aceitando os trade-offs de disponibilidade dirigida por conta, falta de contagem para chaves novas durante saturação por botnet e o risco residual do `409` genérico na troca de e-mail.

## Contexto

Na revisão em 4 lanes do HEAD `8140916`, identificou-se que:
- O `createRateLimiter` anterior retornava bloqueio quando `entries.size >= maxKeys`, permitindo negação de serviço global com baixo volume de IPs distintos.
- O bloqueio apenas por `IP + e-mail` e `IP` não detinha ataques distribuídos contra uma única conta (incluindo `superadmin`).
- A troca de e-mail de membro no painel precisava de mensagem uniforme de conflito e limite de taxa para reduzir enumeração.

## Consequências

### Positivas

- **Fim do DoS global por saturação do mapa:** chaves novas nunca recebem `429` apenas porque o `Map` atingiu `maxKeys` (10.000); o processo mantém teto previsível de memória.
- **Preservação de contadores ativos:** nenhuma chave viva é evictada para dar lugar a chaves novas; atacantes já contabilizados continuam bloqueados até o fim da janela.
- **Mitigação de força bruta distribuída:** `loginAccountLimiter` soma falhas por e-mail normalizado entre múltiplos IPs (20 falhas em 15 min), sem resetar em login bem-sucedido.
- **Confiabilidade de IP atrás de proxy:** contagem de `X-Forwarded-For` da direita para a esquerda conforme `TRUST_PROXY` evita spoofing de cabeçalho pelo cliente.
- **Menor exposição na troca de e-mail:** resposta `409` com mensagem única (`"Este e-mail não pode ser usado. Escolha outro."`) e teto de 10 trocas por hora por admin (`429`).

### Negativas

- **Saturação por botnet em limitadores públicos:** enquanto o mapa de um limiter estiver cheio de chaves vivas, requisições de IPs/chaves inéditos passam sem ser gravadas naquele limiter até a expiração das entradas mais antigas.
- **DoS dirigido por conta:** `loginAccountLimiter` troca o risco de DoS global pelo risco de bloqueio dirigido a uma conta específica (inclusive `superadmin`) por 15 minutos caso um atacante envie 20 senhas erradas para aquele e-mail.
- **Estado por processo:** os contadores (inclusive o limite de 10 trocas de e-mail/hora) residem em memória do processo Node.js, reiniciando a cada deploy/restart e sem compartilhamento entre réplicas futuras.

### Neutras/Riscos Mitigados

- **Risco residual na troca de e-mail (`409` genérico):** embora a mensagem única não revele em qual academia o e-mail já existe, o status `409` ainda sinaliza a um administrador autenticado que o e-mail não está livre; o limite de 10 trocas/hora por admin mitiga enumeração em massa e seu impacto é aceito para o modelo atual em instância única.
- **Escala horizontal futura:** caso o FitGesty passe a rodar múltiplas instâncias simultâneas no Render, os limitadores em memória deverão ser migrados para armazenamento compartilhado (ex.: Redis) em ADR específico.
