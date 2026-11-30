# Deploy no Render — checklist do PR `ajustes-pontuais`

O servidor continua o mesmo (`npm start` → `node backend/server.js`, sem dependências novas, escutando em `PORT`), com front e API na mesma origem. O banco segue no Supabase, com uma tabela nova (`leads_alunos`) e colunas novas. Por isso, **faça os passos 1 e 2 antes do merge**, porque o deploy automático do Render roda assim que a `main` muda.

## 1. Supabase (antes do merge)
Rode no SQL Editor, nesta ordem:
1. `docs/sql/2026-11-29-leads-consultor.sql`: acrescenta colunas novas em `leads_demonstracao` e torna `segmento` opcional. Sem ela, **todo lead de dono de academia enviado pelo bot novo falha**.
2. `docs/sql/2026-11-29-funil-alunos.sql`: acrescenta `cidade`/`uf` em `academies` e cria a tabela `leads_alunos` (funil de alunos do plano Pro). Sem ela, a busca de academias e o envio de lead de aluno falham. **Antes de rodar**, confira o tipo de `academies.id` (a consulta está no cabeçalho do arquivo); se for `text`, troque `uuid` por `text` nas duas colunas indicadas.

3. `docs/sql/2026-11-29-plataforma-config.sql`: cria a tabela `plataforma_config`, que guarda os planos SaaS e as despesas da plataforma no servidor (antes ficavam só no navegador do superadmin). **Sem ela, a tela de Planos e Financeiro do superadmin mostra erro ao salvar.**

5. `docs/sql/2026-11-29-vencimento-planos.sql`: cria `members.plan_end_date` (vencimento do plano do aluno) e garante `financeiro_config.planos_lista` (planos com duração). **Sem ele, o dono não consegue salvar vencimentos nem a duração dos planos; a tela mostra o erro.**

As migrações só acrescentam coisas; o código atual continua funcionando depois delas, por isso podem ser executadas antes do deploy.

4. `docs/sql/2026-11-29-pedidos-privacidade.sql`: cria a tabela `pedidos_privacidade`, onde chegam os pedidos de acesso, correção ou exclusão do formulário da página `/privacidade.html` (link "Privacidade e seus dados (LGPD)" no rodapé da landing). **Sem ela, o formulário mostra erro ao enviar.**

6. `docs/sql/2026-11-30-treinos-exercicios.sql`: acrescenta a coluna `exercicios` (`jsonb`) na tabela `treinos` para guardar os exercícios concluídos no histórico. **Se rodar depois, o servidor tem fallback e grava o treino sem a lista até a coluna existir.**

7. `docs/sql/2026-11-30-academia-telefone.sql`: acrescenta a coluna `owner_phone` (`text`) na tabela `academies` para guardar o telefone opcional do gestor. **Sem ela, o servidor tem fallback e opera sem salvar o telefone até a migração rodar.**

8. `docs/sql/2026-11-30-biometria-webauthn.sql`: garante a tabela `biometrias` com as colunas `public_key`, `alg`, `sign_count`, `user_handle`, `last_used_at`, índice em `user_id` e `ENABLE ROW LEVEL SECURITY`. **Não apaga linhas antigas:** credenciais antigas sem `public_key` apenas deixam de autenticar, e quem tinha biometria precisa cadastrar de novo no Perfil.

9. `docs/sql/2026-11-30-consentimento-acessibilidade.sql`: cria `members.accessibility_consent_at` (`timestamptz`) e `members.accessibility_consent_by` (`text`), que guardam quando e por quem o consentimento de acessibilidade foi dado (prova exigida pela LGPD). **OBRIGATÓRIA:** sem ela, salvar o perfil do aluno ou do painel com acessibilidade falha.

10. `docs/sql/2026-11-30-fichas-treino.sql`: cria `fichas_treino` com `ON DELETE CASCADE` para `members` e `academies`. **Antes de rodar**, confira o tipo de `members.id` e `academies.id` (`uuid` ou `text`), como o comentário do próprio arquivo avisa.

11. `docs/sql/2026-11-30-rls-pedidos-e-leads.sql`: ativa o RLS em `pedidos_privacidade` e `leads_demonstracao`.

Ao abrir o superadmin pela primeira vez, o sistema copia automaticamente os planos e despesas que estavam salvos no navegador daquele computador para o servidor. Faça isso num navegador onde os valores estejam corretos.

**Proteção das tabelas com dados pessoais e operacionais (RLS).** No Supabase, qualquer tabela sem RLS pode ser lida por quem tiver a chave `anon` do projeto. Por isso:
1. Em Supabase → Project Settings → API, veja qual chave está em `SUPABASE_KEY` no Render. O servidor deve usar a **`service_role`**, que fica só no Render e nunca vai para o navegador (hoje o front não usa o Supabase direto).
2. Se for a `service_role`, ative o RLS em **todas** as tabelas do projeto, **sem criar políticas** (a `service_role` ignora RLS e a chave `anon` fica bloqueada em todas):
   ```sql
   ALTER TABLE users ENABLE ROW LEVEL SECURITY;
   ALTER TABLE academies ENABLE ROW LEVEL SECURITY;
   ALTER TABLE members ENABLE ROW LEVEL SECURITY;
   ALTER TABLE biometrias ENABLE ROW LEVEL SECURITY;
   ALTER TABLE acessos ENABLE ROW LEVEL SECURITY;
   ALTER TABLE treinos ENABLE ROW LEVEL SECURITY;
   ALTER TABLE fichas_treino ENABLE ROW LEVEL SECURITY;
   ALTER TABLE equipamentos ENABLE ROW LEVEL SECURITY;
   ALTER TABLE reservas_equipamentos ENABLE ROW LEVEL SECURITY;
   ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
   ALTER TABLE announcements ENABLE ROW LEVEL SECURITY;
   ALTER TABLE despesas ENABLE ROW LEVEL SECURITY;
   ALTER TABLE financeiro_config ENABLE ROW LEVEL SECURITY;
   ALTER TABLE leads_demonstracao ENABLE ROW LEVEL SECURITY;
   ALTER TABLE leads_alunos ENABLE ROW LEVEL SECURITY;
   ALTER TABLE pedidos_privacidade ENABLE ROW LEVEL SECURITY;
   ALTER TABLE plataforma_config ENABLE ROW LEVEL SECURITY;
   ```
3. Se for a `anon`, troque no Render para a `service_role` **antes** de ativar o RLS. Com a `anon` e RLS ativo, o servidor para de ler e gravar.

Depois do deploy, preencha **Cidade e UF** das academias Pro no superadmin: academia sem cidade não aparece para os alunos.

Confira também: `select email from users where role = 'superadmin';`. Se aparecer `mestre@fitgesty.com`, troque a senha ou apague o usuário, porque `mestre123` é uma senha padrão conhecida (está no código).

## 2. Variáveis de ambiente no Render (antes do merge)

| Variável | Valor | Por quê |
|---|---|---|
| `NODE_ENV` | `production` | Liga HSTS e cookie `Secure` e impede a criação do login mestre padrão. |
| `JWT_SECRET` | texto aleatório com **pelo menos 32 caracteres** (ex.: `openssl rand -hex 48`) | **Obrigatório:** com `NODE_ENV=production` o servidor **não sobe** sem ele nem com menos de 32 caracteres. |
| `TRUST_PROXY` | `1` | Sem isso, todos os visitantes chegam com o IP do proxy do Render e o limite de tentativas (login e leads) passa a valer para o site inteiro: depois de alguns envios, todo mundo leva 429. |
| `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` | credencial real do Luccas | Cria o superadmin se ele ainda não existir. **Não existe mais superadmin padrão:** sem essas duas variáveis, o servidor sobe sem superadmin. |
| `PRIVACY_CONTACT_EMAIL` | endereço de privacidade (ex.: `mestre@fitgesty.com`) | Endereço mostrado ao titular, em texto, depois que ele envia o pedido em `/privacidade.html` (ADR-017). Vazio ou inválido: a página mostra uma mensagem genérica, sem e-mail. |
| `SUPABASE_URL` / `SUPABASE_KEY` | já existem | Sem mudança. |
| `FITGESTY_LOCAL_DB`, `ALLOW_DEMO_LOGIN` | **não definir** | São só para desenvolvimento local. |
| `ALLOWED_ORIGINS` | só se outro domínio chamar a API | Antes o CORS era `*`; agora só a mesma origem é aceita. |
| `WEBAUTHN_RP_ID` | domínio do app (ex.: `fitgesty.onrender.com`) | **Obrigatória em produção para biometria:** sem ela e sem `WEBAUTHN_ORIGIN`, o servidor sobe normalmente mas as rotas `/api/webauthn/*` respondem `503`. |
| `WEBAUTHN_ORIGIN` | origem HTTPS do app (ex.: `https://fitgesty.onrender.com`; aceita lista separada por vírgula) | Origem esperada na verificação criptográfica do WebAuthn (nunca derivada de `Host`). |

Trocar o `JWT_SECRET` desconecta quem estiver logado. É esperado.

## Retenção de 12 meses (LGPD)
A limpeza dos dados vencidos é feita por `node scripts/purgar-retencao.js`: sem flag, só conta o que seria apagado; com `--executar`, apaga. Rode primeiro sem a flag, no Shell do Render, para conferir os números. Depois, crie um Cron Job do Render mensal (ex.: `0 3 1 * *`) com o comando `node scripts/purgar-retencao.js --executar`.

## 3. Depois do deploy (teste de fumaça no endereço do Render)
- [ ] A LP abre com as fontes certas (aba Rede: os `.woff2` respondem 200) e sem erro no console.
- [ ] Um lead enviado pelo bot aparece em Superadmin → Leads comerciais.
- [ ] Um lead de aluno enviado para uma academia Pro aparece só no painel do dono dela ("Alunos interessados").
- [ ] Login e logout de superadmin, admin e aluno funcionam.
- [ ] Biometria WebAuthn: entrar como aluno com e-mail e senha, ir em Perfil → "Cadastrar biometria neste aparelho", sair e entrar usando "Entrar com Biometria" com o mesmo e-mail (quem tinha biometria antiga precisa cadastrar de novo).
- [ ] Console sem erros de CSP em LP, login, admin, aluno, superadmin e funcionário. Na aba Rede, nenhuma requisição para fora do site (fontes vêm de `/assets/fonts/`).
- [ ] Senha errada repetida bloqueia só aquele usuário/IP; outra rede continua entrando (confirma o `TRUST_PROXY`).
- [ ] Os logs do Render não mostram `[SEGURANÇA]` nem erros 500.

## Rollback
No Render: Deploys → último deploy anterior → "Rollback". As colunas novas no Supabase não atrapalham o código antigo.

## Notas da Onda 9
- A CSP agora não tem unsafe-inline em script-src nem em style-src. Nenhuma variável nova. Script externo novo precisa de domínio na CSP.
- CI em .github/workflows/ci.yml: o Render publica a main assim que muda, então o merge só deve acontecer com o CI verde.
