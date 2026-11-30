---
numero: 15
titulo: Biometria WebAuthn FIDO2 com Verificação Criptográfica e Vínculo de E-mail
status: Aprovado
data: 2026-11-30
autores: ["founder", "architect", "security-auditor"]
aplica_a: ["backend/webauthn.js", "backend/biometria-store.js", "backend/routes/biometric-routes.js", "backend/routes/public-routes.js", "backend/rate-limits.js", "backend/db.js", "frontend/public/login.html", "frontend/public/login-page.js", "frontend/public/aluno-biometria.js", "docs/sql/2026-11-30-biometria-webauthn.sql", "test/webauthn.test.js"]
tags: ["seguranca", "webauthn", "biometria", "criptografia", "autenticacao"]
---

# ADR-015: Biometria WebAuthn FIDO2 com Verificação Criptográfica e Vínculo de E-mail

## Decisão (Y-Statement)

No contexto de autenticação biométrica do portal do aluno no FitGesty, enfrentando a vulnerabilidade crítica **SECURITY-1** em que o login aceitava apenas um `credentialId` lido do `localStorage` sem desafio nem assinatura criptográfica e permitia cadastro sem prova de sessão por senha, decidimos por implementar verificação WebAuthn nativa com `node:crypto` (zero dependências) validando assinatura ES256/RS256 sobre `authenticatorData || sha256(clientDataJSON)` contra chave pública SPKI armazenada na tabela `biometrias`, exigindo e-mail explícito no login (`POST /api/webauthn/login-options` e `login-verify`), sessão aberta por senha (`amr: 'pwd'`) para cadastro de alunos (`POST /api/webauthn/register-options` e `register-verify`), origem/RP ID estritamente configurados (`WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGIN`) e remoção das rotas legadas `/api/biometric/*`, para alcançar autenticação resistente a falsificação e posse de IDs sem inflar o grafo de dependências, aceitando que desafios e contadores de rate limit em memória (`Map`) valem para uma única instância de servidor (modelo atual no Render) e que credenciais antigas sem `public_key` deixam de autenticar exigindo novo cadastro dos alunos.

## Contexto

Na revisão em 4 lanes, o fluxo anterior de biometria apresentava falhas estruturais:
- `login-page.js` descartava a resposta de `navigator.credentials.get` e enviava apenas `credentialId` salvo no `localStorage`.
- `biometric-routes.js` emitia JWT sem verificar assinatura, desafio, origem, `rpIdHash` nem perfil, além de referenciar `auth` e `getRedirectForRole` sem importá-los.
- O cadastro não guardava chave pública na tabela `biometrias` e aceitava sessões sem distinguir o método de autenticação (`amr`).

A arquitetura escolhida aproveita `response.getPublicKey()` (SPKI DER) e `response.getAuthenticatorData()` das APIs modernas do navegador (WebAuthn Level 2), eliminando a necessidade de parser CBOR ou bibliotecas externas no servidor.

## Consequências

### Positivas

- **Zero dependências externas:** toda a verificação criptográfica (ES256 P-256 em ASN.1 DER e RS256 PKCS#1 v1.5) usa exclusivamente `node:crypto`.
- **Vínculo estrito de conta e método:** a biometria só abre a conta `aluno` dona do e-mail informado e nunca aceita `credentialId` sem prova criptográfica; o cadastro é restrito a `role === 'aluno'` com `amr === 'pwd'`.
- **Proteção contra replay e clonagem:** desafios aleatórios de uso único com TTL (5 min no cadastro, 2 min no login) e verificação monotônica de `sign_count` (aceitando dispositivos que sempre enviam `0`).
- **Configuração segura em produção:** `WEBAUTHN_RP_ID` e `WEBAUTHN_ORIGIN` são obrigatórios em `NODE_ENV=production` (sem eles, rotas respondem `503` sem derrubar o boot); nunca deriva origem de `Host`/`X-Forwarded-Host`.
- **Migração não-destrutiva:** `docs/sql/2026-11-30-biometria-webauthn.sql` apenas adiciona colunas, índice e RLS, ignorando credenciais antigas sem `public_key`.

### Negativas

- Alunos que cadastraram biometria no formato antigo precisarão cadastrar o aparelho novamente no Perfil.
- Navegadores sem suporte a `AuthenticatorAttestationResponse.prototype.getPublicKey()` recebem orientação clara para atualizar o navegador.

### Neutras/Riscos Mitigados

- **Estado em memória (`Map` de desafios e `rate-limits`):** limitado a teto de 10.000 entradas com expiração automática; válido apenas para implantação em instância única (Render atual). Caso o FitGesty escale horizontalmente para múltiplas réplicas, será necessário mover os desafios para armazenamento compartilhado (ex.: tabela/Redis) em ADR futuro.
- **Privacidade no aparelho compartilhado:** o WebAuthn valida o autenticador da plataforma, mas o servidor não distingue qual digital/rosto cadastrado no sistema operacional foi utilizado; a tela do aluno exibe aviso explícito recomendando cadastro apenas em aparelho pessoal.

## Risco residual aceito: enumeração por tamanho do credentialId

O `POST /api/webauthn/login-options` (sem sessão) devolve sempre o mesmo número de entradas em `allowCredentials`, igual ao teto de credenciais por aluno (5). As credenciais reais são completadas com ids sintéticos determinísticos (HMAC do e-mail e do índice, com segredo do servidor) e a lista é embaralhada de forma determinística por e-mail, então nem a quantidade nem a posição revelam quais ids são reais. O tamanho de cada id sintético acompanha o das credenciais reais do mesmo usuário e, sem credencial, usa 32 bytes.

Risco residual: um e-mail sem passkey recebe ids de 32 bytes, enquanto um e-mail cujo autenticador gera ids de outro tamanho (por exemplo, 20 bytes) mostra esse tamanho. Um atacante que conheça os tamanhos típicos pode inferir, com baixa confiança, que o e-mail tem passkey. Não revela dado pessoal além da existência de biometria, e o endpoint mantém limitação de tentativas por IP e por e-mail. Risco aceito; a revisão cabe se o FitGesty passar a aceitar autenticadores com tamanhos de id muito diversos.
