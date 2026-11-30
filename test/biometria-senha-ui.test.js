// Tela de biometria do aluno: confirmação de senha no cadastro (campo, envio e ausência de storage).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUB = path.join(__dirname, '..', 'frontend', 'public');
const ler = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

test('aluno.html: campo biometriaSenha é password, current-password e obrigatório', () => {
  const html = ler('aluno.html');
  const tag = html.match(/<input[^>]*id="biometriaSenha"[^>]*>/);
  assert.ok(tag, 'campo biometriaSenha ausente');
  assert.match(tag[0], /type="password"/);
  assert.match(tag[0], /autocomplete="current-password"/);
  assert.match(tag[0], /\brequired\b/);
  assert.match(html, /<label for="biometriaSenha">Confirme sua senha para cadastrar a biometria<\/label>/);
  assert.doesNotMatch(tag[0], /\sstyle=|\sonclick=/);
});

test('aluno-biometria.js: lê o campo e envia password nas duas chamadas', () => {
  const js = ler('aluno-biometria.js');
  assert.match(js, /getElementById\('biometriaSenha'\)/);
  assert.match(js, /register-options'\s*,\s*'POST'\s*,\s*\{\s*password:\s*senha\s*\}/);
  assert.match(js, /register-verify'\s*,\s*'POST'\s*,\s*\{\s*password:\s*senha\b/);
  // senha vazia: avisa e não chama a API
  const idxVazia = js.indexOf('if (!senha)');
  assert.ok(idxVazia > 0, 'validação de senha vazia ausente');
  assert.ok(idxVazia < js.indexOf('/api/webauthn/register-options'), 'validação deve vir antes da API');
  // campo limpo no finally
  assert.match(js, /finally\s*\{[^}]*campoSenha\.value\s*=\s*''/);
});

test('aluno-biometria.js: a senha não vai para storage nem log', () => {
  const js = ler('aluno-biometria.js');
  const linhas = js.split('\n');
  linhas.forEach((l, i) => {
    if (/senha|biometriaSenha|password/i.test(l)) {
      assert.doesNotMatch(l, /sessionStorage|localStorage|console\./, `linha ${i + 1}: ${l}`);
    }
  });
  const m = js.match(/async function cadastrarBiometria[\s\S]*?\n  \}\n/);
  assert.ok(m, 'função cadastrarBiometria não encontrada');
  assert.doesNotMatch(m[0], /sessionStorage|localStorage|console\./);
});
