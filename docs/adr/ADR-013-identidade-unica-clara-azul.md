---
numero: 13
titulo: Identidade Visual Única (Clara e Azul) em Todo o FitGesty
status: Aprovado
data: 2026-11-29
autores: ["design-system-architect", "frontend-engineer"]
aplica_a: ["frontend/public/design-tokens.css", "frontend/public/fonts.css", "frontend/public/DESIGN.md", "scripts/contrast-check.js", "frontend/public/landing.css", "frontend/public/login.css", "frontend/public/lead-bot.css", "frontend/public/styles.css"]
tags: ["design-system", "identidade-unica", "a11y", "wcag", "tokens", "lgpd"]
---

# ADR-013: Identidade Visual Única (Clara e Azul) em Todo o FitGesty

## Decisão (Y-Statement)

No contexto de unificar a identidade visual do FitGesty — onde a landing page, o login e o consultor usavam uma paleta escura petróleo/terracota (ADR-012) enquanto os painéis administrativos usavam uma paleta clara branca/azul baseada no logo oficial ("Fit" marinho `#0F172A` + "Gesty" azul `#2563EB`) —,
enfrentando a fragmentação da marca, o contraste de cor obrigatório (WCAG AA ≥ 4,5:1 para texto e ≥ 3,0:1 para UI), a necessidade de acessibilidade (modo escuro nos painéis) e a eliminação de atrito cognitivo para os usuários,
decidimos por estabelecer uma fonte única de design tokens semânticos `--fg-*` em `design-tokens.css` baseada na paleta institucional clara e azul do logo, extinguindo a paleta petróleo/terracota (Conjunto B) e os acentos neon descontinuados do Conjunto A,
unificando a marca com o ícone oficial `assets/icon.png` e tipografia Plus Jakarta Sans (`--fg-font-display`) + Inter (`--fg-font-body`) + JetBrains Mono (`--fg-font-mono`),
para alcançar consistência visual completa, clareza editorial, previsibilidade de marca em todos os perfis e zero dependências externas,
aceitando a remoção dos elementos puramente decorativos da LP (hero bento prévia, simulações ilustrativas, parallax) e do login (cartões de marketing), e a manutenção do tema escuro restrito aos painéis logados como recurso de acessibilidade.

## Contexto e Forças

- O logo oficial da marca é "Fit" em marinho `#0F172A` e "Gesty" em azul `#2563EB`.
- O ADR-012 havia introduzido temporariamente a paleta petróleo/areia/terracota com dark-only na LP e login. Isso gerou duas identidades distintas e incoerentes para o mesmo produto.
- `fitgesty-ui.css` já continha uma especificação de tokens `--fg-*` amplamente adotada nos painéis admin, aluno e superadmin.
- Decisão formal do founder (2026-11-29): uma única paleta clara e azul em todo o produto; eliminação do laranja terracota; consolidação dos tokens semânticos `--fg-*` em `design-tokens.css` como fonte única; remoção da caixa "Prévia da interface" e do selo "SISTEMA PARA DONOS DE ACADEMIA" no hero da LP; remoção de pílulas/rótulos decorativos e de cartões promocionais do login.
- O modo escuro dos painéis permanece disponível exclusivamente como mecanismo de acessibilidade via `body:not(.light-theme)` e `body.dark-theme`, sem afetar LP e login (que são estritamente claros).
- WCAG AA: `--fg-text-muted` foi ajustado de `#64748B` para `#5C6B80` para garantir a razão de contraste mínima de 4,5:1 não apenas sobre branco puro (`#FFFFFF`), mas também sobre o fundo gelo (`#F3F7FC`) e superfície suave (`#EEF3FA`).

## Opções Consideradas

1. **Opção 1 — Identidade Única Clara e Azul com `--fg-*` em `design-tokens.css` (ESCOLHIDA).**
   - *Prós:* Alinhamento direto com a marca oficial do FitGesty; eliminação de duplicidade de tokens; contraste verificado matematicamente por script; simplificação do código.
   - *Contras:* Exige migração de todos os arquivos de estilo da LP, login, chat e funcionário.
2. **Opção 2 — Manter as duas identidades (LP/Login petróleo vs Painéis azul).**
   - *Prós:* Menor volume de alterações imediatas de CSS.
   - *Contras:* Rejeitada pelo founder. Fragmenta a percepção de marca e confunde o cliente ao transitar do login para o painel.
3. **Opção 3 — Adotar LP e Login escuro em marinho `#0F172A` em vez de claro.**
   - *Prós:* Preservaria a atmosfera escura noturna.
   - *Contras:* Rejeitada pelo founder. Cria dissonância com o hero institucional e quebra a experiência natural de leitura clara tipo SaaS B2B moderno.

## Consequências

### Positivas
- Uma única fonte da verdade de tokens: `design-tokens.css`.
- Remoção definitiva de `--lp-*` e dos primitivos `--brand-ink`, `--brand-petrol`, `--brand-terracotta`.
- Marca unificada em todos os 6 HTMLs (`assets/icon.png` com logotipo tipográfico em Plus Jakarta Sans).
- Remoção de código legado de parallax e SVGs pesados da prévia do hero.
- Contraste WCAG 2.x auditado e automatizado via `scripts/contrast-check.js`.

### Negativas
- Nenhuma negativa adicional além dos riscos de contraste tratados abaixo.

### Neutras/Riscos Mitigados
- Azul-céu (`--fg-accent-sky: #38BDF8`) tem contraste de apenas 2,14:1 contra branco; seu uso é rigorosamente restrito a fundos, ilustrações técnicas e decoração, sendo VETADO para texto ou controles interativos.
- Âmbar (`--fg-warning: #B45309`) restrito semanticamente a avisos e alertas, nunca como cor de destaque da marca.
