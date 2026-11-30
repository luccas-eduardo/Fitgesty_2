---
numero: 12
titulo: Nova Direção Visual da Landing e do Login — Petróleo, Areia e Terracota, Fontes Self-Hosted e Textura em SVG Inline
status: Substituído por ADR-013 (cor, textura e tema); mantém a decisão de fontes self-hosted
data: 2026-11-29
autores: ["design-system-architect"]
aplica_a: ["frontend/public/design-tokens.css", "frontend/public/fonts.css", "frontend/public/DESIGN.md", "frontend/public/assets/fonts/**", "scripts/contrast-check.js"]
tags: ["design-system", "a11y", "wcag", "tipografia", "self-host", "lgpd", "zero-dependency"]
---

# ADR-012: Nova Direção Visual da Landing e do Login

## Decisão

No contexto de reposicionar a landing page e o login do FitGesty com identidade própria (o preset Fitness OLED é genérico: lima/ciano neon e azul de marca `#2563eb`), enfrentando a restrição de que admin/aluno/superadmin/funcionario não podem mudar visualmente agora, a obrigação de contraste WCAG AA medido, a regra de zero dependências e a LGPD (sem requisição a CDN de fontes), decidimos por adicionar um segundo conjunto de tokens aditivo (`--brand-<cor>` e `--lp-*`) com a nova paleta petróleo/areia/terracota, tipografia Plus Jakarta Sans + Inter + JetBrains Mono self-hosted e textura em SVG inline, validado por um script de contraste, para alcançar uma identidade distinta, acessível e verificável sem regressão nas telas logadas, aceitando a convivência temporária de dois conjuntos de tokens, a restrição de uso de certas cores imposta pela medição e uma pendência residual de CDN de fontes até a migração do `@import` legado.

Detalhamento:

1. **Conjunto B aditivo em `design-tokens.css`**, isolado por prefixo, sem renomear nem alterar nenhum token existente.
2. **Paleta**: `#0A0F14` (ink, base), `#0F3D3E` (petróleo, atmosfera), `#2E6F73` (teal, estrutura), `#7FB3B8` (teal suave, apoio), `#EADCC8` (areia, leitura), `#C6601F` (terracota, CTA/acento), mais derivados medidos: `#0D1319` (superfície elevada), `#D26B2A` (hover do CTA) e feedback `#F2927A` / `#8CCFA0` / `#E5B567`.
3. **Tipografia** self-hosted em woff2 variável subset latin, declarada em `fonts.css` com `font-display: swap`; escala fluida com `clamp()`.
4. **Textura**: grão em SVG inline (`feTurbulence`, data: URI, opacidade 0.04) + grade CSS (5%) + atmosfera de luz petróleo, só como tokens e utilitários; a aplicação fica para a próxima onda.
5. **Contraste calculado** por `scripts/contrast-check.js` (lê o próprio `design-tokens.css`), com regras de uso derivadas das reprovações medidas.

Consequência de design mais importante: **texto sobre o CTA terracota é ink (`#0A0F14`)**, não areia nem branco.

## Contexto e Forças

- A LP e o login precisam de identidade distinta do painel; as telas logadas não podem mudar nesta etapa (risco de regressão visual).
- `design-tokens.css` já define `--font-display/--font-mono` (Space Grotesk/JetBrains Mono) e `--brand-blue*`, consumidos por 6 HTML e vários CSS; sobrescrevê-los quebraria o painel. Daí o namespace `--lp-*`.
- O `design-tokens.css` atual importa Google Fonts por `@import` (linha 6): cada visitante dispara requisição a terceiros com seu IP, o que conflita com a LGPD e com a regra zero-dependência.
- Texto pequeno sobre `#C6601F` e bordas `#2E6F73` sobre petróleo são os pontos frágeis da paleta obrigatória; precisavam ser medidos, não estimados.

## Opções Consideradas

1. **Opção 1 — Conjunto B aditivo (`--brand-*`/`--lp-*`) + fontes self-hosted + script de contraste (ESCOLHIDA).** Zero regressão nas telas logadas; migração gradual; contraste verificável e repetível.
2. **Opção 2 — Substituir os tokens existentes pela nova paleta (big-bang).** Rejeitada: muda admin/aluno/superadmin/funcionario imediatamente, contraria o escopo e o risco é alto sem auditoria visual.
3. **Opção 3 — Manter Google Fonts via CDN (`@import`/`<link>`).** Rejeitada: LGPD (IP do visitante a terceiro), dependência externa e latência extra; viola zero-dependência.
4. **Opção 4 — Texto do CTA em areia ou branco, com terracota escurecida.** Avaliada e rejeitada: areia sobre `#C6601F` = 3.06:1 e branco = 4.12:1 (reprovam 4.5); escurecer a terracota descaracterizaria a cor obrigatória do founder. Com ink o CTA mantém `#C6601F` exato e passa (4.67:1), sem tom derivado de fundo de botão.
5. **Opção 5 — Textura por PNG/WebP externo.** Rejeitada: mais um arquivo e bytes, sem ganho; o SVG inline tem ~330 bytes, escala bem e não gera requisição.

## Consequências

### Positivas
- Telas logadas intocadas; o conjunto B pode ser migrado tela a tela.
- 43/43 pares obrigatórios passam AA; o script é reexecutável (`node scripts/contrast-check.js`, exit 1 se algum par obrigatório falhar) e lê os valores reais do CSS, sem cópia desincronizada.
- Fontes servidas do próprio domínio (~107 KB as três do tema LP), licença OFL registrada, sem terceiros.
- Textura compatível com CSP `img-src 'self' data:` (SVG sem recurso externo nem script); o repositório hoje não define CSP.

### Negativas
- Dois conjuntos de tokens convivem até a migração (dívida controlada, plano em `DESIGN.md` seção 8).
- Terracota como texto pequeno: só sobre `--lp-bg` (4.67) e `--lp-surface` (4.53); sobre petróleo reprova (2.90, nem texto grande).
- Teal `#2E6F73` como borda funcional só sobre ink/surface (3.33/3.24); sobre petróleo (2.07) usa-se `--lp-border-strong` (`#7FB3B8`).
- Sobre textura combinada (grade+grão) texto pequeno em terracota, ou em teal-soft sobre petróleo, só garante ~4.0-4.2: exige superfície plana, areia ou texto grande.
- `#D26B2A` (hover) é mais claro que o base: o hover "acende" em vez de escurecer; o `:active` volta ao base com `translateY(1px)`.

### Neutras/Riscos Mitigados
- **Dark-only** na LP/login (sem perna clara); toda a paleta está medida. Se o founder exigir perna clara, nova decisão.
- **Pendência LGPD residual:** o `@import` de Google Fonts em `design-tokens.css` permanece (removê-lo agora mudaria o painel). `fonts.css` já traz Space Grotesk self-hosted para viabilizar a remoção quando os 6 HTML linkarem `fonts.css`; até lá, páginas que linkam `design-tokens.css` ainda contatam `fonts.googleapis.com`.
- O Conjunto A (Fitness OLED) não foi auditado em contraste nesta etapa.
- Derivados (`#0D1319`, `#D26B2A`, coral/mint/amber) e a paleta de feedback são propostas do arquiteto, medidas, pendentes de ratificação do founder.
- Renderização visual do grão em navegador real não verificada (XML do SVG validado; contraste do pior caso calculado); auditoria visual fica com o `frontend-sentinel`.

## Matriz de contraste real (`node scripts/contrast-check.js`)

```
Contraste WCAG 2.x — tema LP  (fonte: frontend/public/design-tokens.css, grão alfa=0.04)
Limiares: texto 4.5 | texto grande 3.0 | UI/borda/foco 3.0

CAT    PAR                                                           FG       BG       RAZÃO    LIM  RESULTADO
REQ    lp-text × lp-bg                                               #EADCC8  #0A0F14  14.27:1  4.5  PASS
REQ    lp-text-support × lp-bg                                       #7FB3B8  #0A0F14  8.29:1   4.5  PASS
REQ    lp-text × lp-surface                                          #EADCC8  #0D1319  13.85:1  4.5  PASS
REQ    lp-text-support × lp-surface                                  #7FB3B8  #0D1319  8.04:1   4.5  PASS
REQ    lp-text × lp-surface-petrol                                   #EADCC8  #0F3D3E  8.86:1   4.5  PASS
REQ    lp-text-support × lp-surface-petrol                           #7FB3B8  #0F3D3E  5.15:1   4.5  PASS
REQ    lp-text-accent × lp-bg                                        #C6601F  #0A0F14  4.67:1   4.5  PASS
REQ    lp-text-accent × lp-surface                                   #C6601F  #0D1319  4.53:1   4.5  PASS
VETADO lp-text-accent × lp-surface-petrol (uso vetado)               #C6601F  #0F3D3E  2.90:1   3.0  FAIL (esperado: uso vetado)  — nem como texto grande
REQ    lp-text-on-cta (ink) × lp-cta-bg                              #0A0F14  #C6601F  4.67:1   4.5  PASS
REQ    lp-text-on-cta (ink) × lp-cta-bg-hover                        #0A0F14  #D26B2A  5.38:1   4.5  PASS
REQ    lp-text-on-cta (ink) × lp-cta-bg-active                       #0A0F14  #C6601F  4.67:1   4.5  PASS
INFO   candidato: sand × lp-cta-bg (REJEITADO)                       #EADCC8  #C6601F  3.06:1   4.5  FAIL (info)  — decisão ADR-012
INFO   candidato: #FFFFFF × lp-cta-bg (REJEITADO)                    #FFFFFF  #C6601F  4.12:1   4.5  FAIL (info)  — decisão ADR-012
INFO   candidato: ink × lp-cta-bg (ADOTADO)                          #0A0F14  #C6601F  4.67:1   4.5  PASS (info)  — decisão ADR-012
REQ    lp-feedback-error × lp-bg                                     #F2927A  #0A0F14  8.40:1   4.5  PASS
REQ    lp-feedback-error × lp-surface                                #F2927A  #0D1319  8.15:1   4.5  PASS
REQ    lp-feedback-error × lp-surface-petrol                         #F2927A  #0F3D3E  5.22:1   4.5  PASS
REQ    lp-feedback-success × lp-bg                                   #8CCFA0  #0A0F14  10.58:1  4.5  PASS
REQ    lp-feedback-success × lp-surface                              #8CCFA0  #0D1319  10.27:1  4.5  PASS
REQ    lp-feedback-success × lp-surface-petrol                       #8CCFA0  #0F3D3E  6.57:1   4.5  PASS
REQ    lp-feedback-warning × lp-bg                                   #E5B567  #0A0F14  10.20:1  4.5  PASS
REQ    lp-feedback-warning × lp-surface                              #E5B567  #0D1319  9.91:1   4.5  PASS
REQ    lp-feedback-warning × lp-surface-petrol                       #E5B567  #0F3D3E  6.34:1   4.5  PASS
REQ    lp-feedback-info × lp-bg                                      #7FB3B8  #0A0F14  8.29:1   4.5  PASS
REQ    lp-feedback-info × lp-surface                                 #7FB3B8  #0D1319  8.04:1   4.5  PASS
REQ    lp-feedback-info × lp-surface-petrol                          #7FB3B8  #0F3D3E  5.15:1   4.5  PASS
REQ    lp-border (teal) × lp-bg                                      #2E6F73  #0A0F14  3.33:1   3.0  PASS
REQ    lp-border (teal) × lp-surface                                 #2E6F73  #0D1319  3.24:1   3.0  PASS
VETADO lp-border (teal) × lp-surface-petrol (uso vetado)             #2E6F73  #0F3D3E  2.07:1   3.0  FAIL (esperado: uso vetado)  — em petrol, borda funcional usa lp-border-strong
REQ    lp-border-strong (teal-soft) × lp-bg                          #7FB3B8  #0A0F14  8.29:1   3.0  PASS
REQ    lp-border-strong (teal-soft) × lp-surface                     #7FB3B8  #0D1319  8.04:1   3.0  PASS
REQ    lp-border-strong (teal-soft) × lp-surface-petrol              #7FB3B8  #0F3D3E  5.15:1   3.0  PASS
REQ    lp-focus-ring (sand) × lp-bg                                  #EADCC8  #0A0F14  14.27:1  3.0  PASS
REQ    lp-focus-ring (sand) × lp-surface                             #EADCC8  #0D1319  13.85:1  3.0  PASS
REQ    lp-focus-ring (sand) × lp-surface-petrol                      #EADCC8  #0F3D3E  8.86:1   3.0  PASS
REQ    lp-focus-ring (sand) × lp-cta-bg (adjacente)                  #EADCC8  #C6601F  3.06:1   3.0  PASS
REQ    lp-cta-bg × lp-bg (limite do botão)                           #C6601F  #0A0F14  4.67:1   3.0  PASS
REQ    lp-cta-bg × lp-surface (limite do botão)                      #C6601F  #0D1319  4.53:1   3.0  PASS
REQ    lp-cta-bg-hover × lp-bg                                       #D26B2A  #0A0F14  5.38:1   3.0  PASS
INFO   lp-border-hairline × lp-bg (decorativo)                       #25282A  #0A0F14  1.29:1   3.0  FAIL (info)  — não exigido: sem função informativa
REQ    lp-text × lp-scrim sobre imagem branca (pior caso)            #EADCC8  #4F5256  5.82:1   4.5  PASS
REQ    lp-text × lp-bg + grão (pior caso)                            #EADCC8  #14191D  13.16:1  4.5  PASS
REQ    lp-text-support × lp-surface-petrol + grão (pior caso)        #7FB3B8  #194546  4.58:1   4.5  PASS
REQ    lp-text-support × lp-surface-petrol + linha de grade          #7FB3B8  #154344  4.72:1   4.5  PASS
REQ    lp-text × lp-surface-petrol + grade + grão                    #EADCC8  #1E4A4C  7.24:1   4.5  PASS
REQ    lp-text-accent × lp-bg + grão — só texto grande (restrição)   #C6601F  #14191D  4.31:1   3.0  PASS  — texto pequeno terracota: só em superfície plana
REQ    lp-text-accent × lp-bg + grade + grão — só texto grande       #C6601F  #192025  3.98:1   3.0  PASS  — idem
REQ    lp-text-support × petrol + grade + grão — só texto grande     #7FB3B8  #1E4A4C  4.21:1   3.0  PASS  — texto pequeno de apoio: superfície plana ou lp-text

Obrigatórios: 43/43 PASS, 0 FAIL.
RESULTADO GERAL: PASS
```

## Referências
- WCAG 2.2 (texto 1.4.3: 4.5:1, grande 3:1; componentes de UI 1.4.11: 3:1; foco visível 2.4.7) — https://www.w3.org/TR/WCAG22/ (1.4.3 Contrast (Minimum) AA, 1.4.11 Non-text Contrast AA e 2.4.7 Focus Visible AA, verificados em 2026-11-29).
- `frontend/public/DESIGN.md`, `frontend/public/design-tokens.css` (bloco `LP:TOKENS`), `frontend/public/fonts.css`.
