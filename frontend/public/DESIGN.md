# DESIGN.md — Contrato Visual do FitGesty

> **Fonte Única da Verdade:** `design-tokens.css` (ADR-013).
> Paleta unificada clara e azul ("Fit" marinho `#0F172A` + "Gesty" azul `#2563EB`) em todo o produto:
> Landing Page, Login, Consultor/Chat e todos os perfis logados (Admin, Aluno, Superadmin, Funcionário).
> Zero dependências externas (sem CDNs, sem Google Fonts, sem bibliotecas pesadas).

---

## 1. Identidade e Filosofia Visual

- **Marca Oficial:** "Fit" em marinho profundo (`--fg-text: #0F172A`) e "Gesty" em azul institucional (`--fg-primary: #2563EB`), com tipografia de exibição em Plus Jakarta Sans (`--fg-font-display`).
- **Padrão de Cor:** Fundo gelo refinado (`--fg-bg: #F3F7FC`), superfícies brancas puras (`--fg-surface: #FFFFFF`) e cartões suaves (`--fg-surface-muted: #EEF3FA`).
- **Faixa Marinho Institucional:** Seções de alto contraste e cabeçalhos principais utilizam a faixa marinho (`--fg-band: #0F172A`), com texto branco (`--fg-on-band: #FFFFFF`) e apoio azul-gelo (`--fg-on-band-sec: #93C5FD`).
- **Acessibilidade:**
  - WCAG 2.x nível AA rigoroso: contraste ≥ 4,5:1 para texto normal e ≥ 3,0:1 para elementos funcionais de interface.
  - Modo escuro preservado nos painéis logados via `body:not(.light-theme)` e `body.dark-theme` como recurso de acessibilidade visual. A Landing Page e a tela de Login operam estritamente no tema claro institucional.
  - Suporte completo a Alto Contraste (`body.high-contrast`) e Fonte Maior (`body.large-font`).

---

## 2. Mapa de Tokens Semânticos (`--fg-*`)

| Papel Semântico | Token | Valor Padrão (Claro) | Variante Escura (Painéis) | Regra de Uso |
|---|---|---|---|---|
| Fundo da página | `--fg-bg` | `#F3F7FC` (gelo) | `#0B1120` | Fundo principal da aplicação |
| Superfície / cartão | `--fg-surface` | `#FFFFFF` | `#111827` | Cartões, tabelas, modais |
| Superfície suave | `--fg-surface-muted` | `#EEF3FA` | `#1E293B` | Cabeçalhos de tabela, cards secundários |
| Texto principal | `--fg-text` | `#0F172A` (marinho do logo) | `#F8FAFC` | Títulos, rótulos e leitura densa (≥ 16:1) |
| Texto de apoio | `--fg-text-sec` | `#475569` | `#CBD5E1` | Parágrafos de apoio e legendas (≥ 7:1) |
| Texto discreto | `--fg-text-muted` | `#5C6B80` | `#94A3B8` | Metadados e datas (≥ 4,5:1 sobre branco e gelo) |
| Borda decorativa | `--fg-border` | `#E2E8F0` | `#1F2937` | Divisórias e bordas sutis |
| Borda funcional | `--fg-border-strong` | `#64748B` | `#475569` | Campos de formulário, inputs (≥ 3:1) |
| Ação primária | `--fg-primary` | `#2563EB` | `#3B82F6` | Botões primários, links ativos |
| Ação primária (hover) | `--fg-primary-hover` | `#1D4ED8` | `#60A5FA` | Estado de foco e hover do botão primário |
| Texto sobre ação | `--fg-on-primary` | `#FFFFFF` | `#0F172A` | Texto do botão primário (≥ 4,5:1) |
| Fundo suave da ação | `--fg-primary-soft` | `#EFF6FF` | `rgba(59, 130, 246, 0.14)` | Tags, pílulas de status, estados selecionados |
| Borda suave da ação | `--fg-primary-border` | `#BFDBFE` | `rgba(59, 130, 246, 0.35)` | Contornos de tags primárias |
| Destaque decorativo | `--fg-accent-sky` | `#38BDF8` | `#38BDF8` | **VETADO como texto/UI sobre branco** (~2,1:1). Exclusivo para iluminação, ilustrações técnicas e decoração |
| Destaque suave | `--fg-accent-sky-soft` | `#E0F2FE` | `rgba(56, 189, 248, 0.15)` | Gradientes de fundo suaves |
| Faixa marinho | `--fg-band` | `#0F172A` | `#0B1120` | Faixas de contraste e hero bands |
| Texto sobre faixa | `--fg-on-band` | `#FFFFFF` | `#F8FAFC` | Texto sobre a faixa marinho (≥ 17:1) |
| Texto secundário faixa | `--fg-on-band-sec` | `#93C5FD` | `#93C5FD` | Texto de apoio sobre marinho (≥ 9:1) |
| Foco acessível | `--fg-focus-ring` | `#2563EB` | `#60A5FA` | Anel de foco: 2px sólido + offset (≥ 3:1) |
| Sucesso | `--fg-success` | `#15803D` | `#22C55E` | Confirmações e status positivo (≥ 4,5:1) |
| Sucesso suave | `--fg-success-soft` | `#DCFCE7` | `rgba(34, 197, 94, 0.18)` | Fundo de pílulas de sucesso |
| Erro / Perigo | `--fg-danger` | `#B91C1C` | `#EF4444` | Alertas e erros críticos (≥ 4,5:1) |
| Erro suave | `--fg-danger-soft` | `#FEE2E2` | `rgba(239, 68, 68, 0.18)` | Fundo de banners de erro |
| Aviso | `--fg-warning` | `#B45309` | `#F59E0B` | **Apenas para avisos reais** (vencimento, atenção). Proibido como cor de marca |
| Aviso suave | `--fg-warning-soft` | `#FEF3C7` | `rgba(245, 158, 11, 0.18)` | Fundo de pílulas de aviso |

---

## 3. Tipografia Oficial

Todas as famílias tipográficas são estritamente auto-hospedadas em WOFF2 variável em `frontend/public/assets/fonts/`:
- **Display / Títulos:** `'Plus Jakarta Sans', system-ui, -apple-system, sans-serif` (`--fg-font-display`) — usada na marca, headlines da Landing Page e títulos de destaque.
- **Corpo / Interface:** `'Inter', system-ui, -apple-system, sans-serif` (`--fg-font-body`) — usada em parágrafos, formulários, tabelas e controles de painel.
- **Métricas / Código:** `'JetBrains Mono', monospace` (`--fg-font-mono`) — usada em números tabulares, horários, relógio e identificadores.

*Landing Page (ADR-016):* números de destaque (índices, passos, preços, numeração das seções) usam `--fg-font-display` com `font-variant-numeric: lining-nums proportional-nums`; rótulos, selos e "Em breve" usam `--fg-font-body`. A LP não usa `--fg-font-mono`.

*Nota de descontinuação:* A fonte legada `Space Grotesk` foi completamente removida do projeto (ADR-013).

---

## 4. Regras Canônicas de Uso e Vetos

1. **Veto ao Azul-Céu como Texto:** `--fg-accent-sky` (`#38BDF8`) possui razão de contraste de apenas 2,14:1 contra branco. É terminantemente proibido utilizá-lo como cor de texto, ícone informativo ou borda funcional. Seu uso é restrito a preenchimentos decorativos e iluminação SVG.
2. **Uso Restrito do Âmbar (`--fg-warning`):** O tom âmbar é reservado exclusivamente para sinalização de aviso funcional (ex.: pendência de pagamento, data de expiração). Jamais deve ser utilizado como cor de destaque da marca, botão de call-to-action ou elemento decorativo.
3. **Faixa Marinho com Alto Contraste:** Qualquer contêiner estilizado com fundo marinho (`--fg-band`) deve empregar obrigatoriamente texto branco (`--fg-on-band`) ou azul-gelo (`--fg-on-band-sec`), garantindo contraste mínimo de 9:1.
3.1. **Faixas Fotográficas da LP (ADR-016):** as duas faixas com foto (hero e faixa entre Produto e Planos) levam uma camada `--fg-band` de 80% a 88% de opacidade; o texto claro sobre elas tem de passar 4,5:1 no pior caso (pixel branco da foto), registrado em `scripts/contrast-check.js`. É a única exceção à LP toda clara do ADR-013.
4. **Sem Rótulos em Caixa/Pílula Decorativa:** Na Landing Page, os rótulos de seção são renderizados como texto limpo (`--fg-text-sec`), sem bordas nem fundos artificiais. Selos e pílulas são restritos a informações funcionais reais (ex.: "Em breve", "Mais completo") utilizando `--fg-primary-soft` com texto `--fg-primary`.
5. **Ajuste Medido do Texto Discreto:** O valor inicial `#64748B` atingiu apenas 4,42:1 sobre o fundo gelo (`#F3F7FC`) e 4,27:1 sobre superfície suave (`#EEF3FA`), reprovando o limiar WCAG AA de 4,5:1. Conforme mandatado pelo brief, o valor foi calibrado para `#5C6B80`, atingindo conformidade plena em todas as superfícies claras (`#FFFFFF`: 5,43:1, `#F3F7FC`: 5,04:1, `#EEF3FA`: 4,87:1).
