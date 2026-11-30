// Identidade única (Onda 5, ADR-013): nenhuma paleta antiga, nenhuma prévia no hero,
// fontes locais antes dos tokens e nenhum ícone de raio genérico nos painéis.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'frontend', 'public');
const ler = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const arquivos = (ext) => fs.readdirSync(PUBLIC).filter((f) => f.endsWith(ext));

test('identidade: nenhum token --lp-* nem resto da paleta petróleo/terracota', () => {
  const proibidos = [/--lp-/, /terracot/i, /petrol/i, /C6601F/i, /D26B2A/i];
  for (const ext of ['.css', '.html', '.js']) {
    for (const f of arquivos(ext)) {
      const src = ler(f);
      for (const re of proibidos) {
        assert.ok(!re.test(src), `${f} ainda usa ${re} (paleta antiga)`);
      }
    }
  }
});

test('identidade: Space Grotesk saiu do CSS e do HTML', () => {
  for (const ext of ['.css', '.html', '.js']) {
    for (const f of arquivos(ext)) {
      assert.ok(!/Space Grotesk/.test(ler(f)), `${f} ainda declara Space Grotesk`);
    }
  }
});

test('identidade: toda página com tokens carrega fonts.css antes de design-tokens.css', () => {
  for (const f of ['index.html', 'login.html', 'admin.html', 'aluno.html', 'superadmin.html', 'funcionario.html']) {
    const src = ler(f);
    const iFonts = src.indexOf('href="fonts.css"');
    const iTokens = src.indexOf('href="design-tokens.css"');
    assert.ok(iFonts >= 0, `${f} não linka fonts.css`);
    assert.ok(iTokens >= 0, `${f} não linka design-tokens.css`);
    assert.ok(iFonts < iTokens, `${f}: fonts.css deve vir antes de design-tokens.css`);
  }
});

test('identidade: painéis usam o logo real, sem o ícone de raio genérico', () => {
  for (const f of ['admin.html', 'aluno.html', 'superadmin.html']) {
    const src = ler(f);
    assert.ok(!/M13 2L3 14h9/.test(src), `${f} ainda tem o ícone de raio`);
    assert.match(src, /assets\/icon-128\.png/, `${f} sem o logo real`);
  }
});

test('identidade: hero da LP sem a prévia da interface nem o selo em caixa', () => {
  const src = ler('index.html');
  assert.ok(!/Prévia da interface/.test(src), 'hero ainda mostra "Prévia da interface"');
  assert.ok(!/Simulação ilustrativa/.test(src), 'hero ainda mostra "Simulação ilustrativa"');
  assert.ok(!/SISTEMA PARA DONOS DE ACADEMIA/.test(src), 'selo em caixa ainda presente no hero');
});

test('identidade: painéis sem hex literal fora dos tokens', () => {
  for (const f of ['admin.html', 'aluno.html', 'superadmin.html', 'funcionario.html', 'fitgesty-ui.css', 'fg-utilitarios.css', 'admin-recursos.js']) {
    const src = ler(f);
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(src), f + ' tem cor hexadecimal literal fora de design-tokens.css');
  }
});
