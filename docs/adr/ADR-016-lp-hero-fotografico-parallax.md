---
numero: 16
titulo: Landing page clara com duas faixas fotográficas escurecidas e parallax
status: Aprovado
data: 2026-11-30
autores: ["design-system-architect", "frontend-engineer"]
aplica_a: ["frontend/public/index.html", "frontend/public/landing.css", "frontend/public/lp-parallax.js", "frontend/public/lead-bot.css", "frontend/public/assets/lp/", "scripts/contrast-check.js", "test/lp-parallax.test.js"]
tags: ["landing-page", "parallax", "fotografia", "a11y", "wcag", "desempenho", "tipografia"]
---

# ADR-016: Landing page clara com duas faixas fotográficas escurecidas e parallax

## Decisão (Y-Statement)

No contexto de dar mais presença de academia à landing page do FitGesty, que desde o ADR-013 é toda clara, sem nenhuma fotografia e sem movimento (o ADR-013 removeu o parallax antigo), enfrentando o pedido do fundador de reduzir o brilho para não dificultar a leitura, o contraste obrigatório de 4,5:1 para texto, o custo de rolagem em celulares, a ausência de `background-attachment: fixed` no iPhone e a CSP sem `unsafe-inline`, decidimos por manter o restante da página clara e abrir uma exceção ao ADR-013 em apenas duas faixas fotográficas (o hero e uma faixa de convite entre "Produto" e "Planos"), cada uma com uma `<img>` real sob uma camada marinho derivada de `--fg-band` com opacidade de 78% a 90% (mínimo de 80% adotado), texto claro por cima e deslocamento vertical por `transform` controlado por um script vanilla que só grava a variável CSS `--fg-parallax-y`, para alcançar fundo em movimento nas landing pages de academia sem perder a legibilidade (texto claro com razão de contraste mínima de 5,29:1 mesmo sobre um pixel branco da foto, registrada em `scripts/contrast-check.js`), imagens com dimensões fixas sem salto de layout e zero dependências, aceitando duas imagens de cerca de 230 KB que pesam no primeiro carregamento (mitigado por `srcset` com versões de 960 px, `preload` do hero e `loading="lazy"` na faixa do meio) e o risco de a foto ficar quase invisível sob a camada escura.

## Contexto e Forças

- O ADR-013 fixou identidade clara e azul em toda a LP e removeu o parallax e os elementos decorativos do hero. Este ADR **não revoga** o ADR-013: registra uma exceção limitada a duas faixas. Cabeçalho, seções, cartões, planos, chat e rodapé continuam claros.
- Pedido do fundador, com ênfase: "diminuir o brilho para não dificultar a leitura do usuário na LP". A legibilidade do texto sobre a foto é o critério número 1.
- As imagens são fotografias do Pexels, com licença de uso comercial gratuito e sem atribuição obrigatória. A licença não cobre marcas que aparecem nas fotos; com a camada escura, o "BOXPT" nas colunas do hero e o texto de fabricante nas anilhas da faixa ficam ilegíveis.
  - Hero (`hero-academia.jpg` e `hero-academia-960.jpg`): Pexels, foto 9545907, "An Empty Gym", de Tubarones Photography, https://www.pexels.com/photo/an-empty-gym-9545907/
  - Faixa do meio (`faixa-academia.jpg` e `faixa-academia-960.jpg`): Pexels, foto 1552252, "Barbell on the Floor", de Leon Mart, https://www.pexels.com/photo/barbell-on-the-floor-1552252/
  - Ambas foram escurecidas antes de entrar no repositório (exposição de -0,9 EV no hero e de -0,5 EV na faixa, saturação de 0,8) e recomprimidas: 1920 px com até 260 KB e 960 px com até 120 KB.
- As imagens de `.tear/briefs/referencias-lp/` são só referência de estilo e não vão para o site (sem licença confirmada).
- A CSP não aceita `style=""`, `<style>` nem `el.style.cssText`. `el.style.setProperty('--fg-parallax-y', ...)` passa e é coberto pelo `test/csp.test.js`.
- A variável é `--fg-parallax-y` (e não `--lp-parallax-y`): o `test/identidade.test.js` proíbe qualquer `--lp-*` desde o ADR-013.
- Pior caso de contraste: pixel branco da foto debaixo da parte mais clara da camada. Com 80% de `--fg-band` sobre branco, `--fg-on-band` tem 9,54:1 e `--fg-on-band-sec` tem 5,29:1.

## Opções Consideradas

1. **Opção 1 — `<img>` real em contêiner `aria-hidden`, com camada marinho e `translate3d` por variável CSS (ESCOLHIDA).**
   - *Prós:* `width`/`height` e `srcset` evitam salto de layout e baixam 960 px no celular; funciona no iPhone; só `transform` anima (GPU); passa na CSP; movimento reduzido é tratado no CSS e no JS.
   - *Contras:* exige um script de cerca de 120 linhas e uma imagem mais alta que o contêiner.
2. **Opção 2 — `background-image` com `background-attachment: fixed`.**
   - *Prós:* zero JavaScript.
   - *Contras:* não funciona no iPhone, pesa na rolagem, não tem `srcset` nem prioridade de carregamento, e o navegador não reserva espaço (risco de salto de layout). Rejeitada.
3. **Opção 3 — Manter a LP sem fotografia (estado do ADR-013).**
   - *Prós:* nenhum custo de peso nem de manutenção.
   - *Contras:* o fundador pediu fundo em movimento como nas landing pages de academia. Rejeitada.

## Consequências

### Positivas
- A LP ganha identidade de academia sem perder a base clara do ADR-013: só duas faixas são fotográficas.
- Legibilidade garantida por cálculo: os pares do texto claro sobre a foto escurecida estão em `scripts/contrast-check.js` (pior caso com pixel branco) e a opacidade mínima da camada é lida de `landing.css`, sem número duplicado.
- Desempenho: `<img>` com dimensões fixas, `fetchpriority="high"` e `preload` só no hero, `loading="lazy"` na faixa do meio, `will-change` só na imagem em movimento, um único listener passivo e um `requestAnimationFrame` por quadro, ligados só enquanto a faixa está visível.
- A faixa marinho de pilares logo abaixo do hero passou a ser clara, para não se fundir com o hero escuro.
- Números de destaque (índices, passos, preços, numeração das seções) passaram a usar Plus Jakarta Sans com algarismos de linha proporcionais, e rótulos, selos e "Em breve" passaram a usar Inter. A aparência de terminal (JetBrains Mono) saiu da LP e do chat.

### Negativas
- Mais 2 imagens (cerca de 230 KB cada na tela grande, 90 a 100 KB no celular) além do conjunto atual da LP.
- Duas faixas escuras quebram a regra "LP toda clara" do ADR-013 e precisam ser mantidas como exceção documentada.
- Sob 80% a 90% de marinho, a foto fica discreta; esse é o preço da legibilidade pedida.

### Neutras/Riscos Mitigados
- Foto com marca visível: a licença não cobre marcas; a camada escura as torna ilegíveis. Trocar a foto exige conferir isso de novo.
- Borda vazia da imagem durante o movimento: o script limita o deslocamento à folga real da imagem (`offsetHeight` da imagem menos a do contêiner) e reduz o fator se necessário.
- Movimento reduzido: com `prefers-reduced-motion: reduce` o CSS zera o `transform` e o script nem registra o listener; se a preferência mudar com a página aberta, a imagem para.
- Sem JavaScript, a imagem fica centralizada e parada, e o fundo marinho garante o contraste do texto enquanto a foto não carrega.
- JetBrains Mono continua no `@font-face` porque os painéis usam; a LP não a carrega nem a pré-carrega.
