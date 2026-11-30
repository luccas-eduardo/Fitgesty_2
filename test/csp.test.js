/*
  Onda 9 — guarda da CSP sem 'unsafe-inline'. Varre o frontend estático e falha se algo
  inline voltar: handlers on*=, style=, <style> ou <script> sem src, criação dinâmica de <style>,
  e ações data-acao sem handler registrado. Também confere que cada arquivo referenciado existe.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'frontend', 'public');
const lerArq = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const arquivos = (ext) => fs.readdirSync(PUBLIC).filter((f) => f.endsWith(ext)).sort();

const HANDLER_ON = /\son(click|change|input|submit|keydown|keyup|focus|blur|load|error|mouseover|mouseout)\s*=/i;

test('HTML: sem handlers on*=, sem style=, sem <style> e sem <script> inline', () => {
  for (const f of arquivos('.html')) {
    const h = lerArq(f);
    assert.doesNotMatch(h, HANDLER_ON, `${f} tem handler inline`);
    assert.doesNotMatch(h, /\sstyle\s*=/i, `${f} tem style= inline`);
    assert.doesNotMatch(h, /<style[\s>]/i, `${f} tem bloco <style>`);
    const scriptsSemSrc = [...h.matchAll(/<script(?![^>]*\ssrc=)[^>]*>/gi)];
    assert.equal(scriptsSemSrc.length, 0, `${f} tem <script> inline`);
  }
});

test('JS: sem handlers on*= em markup, sem style= e sem <style> criado por script', () => {
  for (const f of arquivos('.js')) {
    const s = lerArq(f);
    assert.doesNotMatch(s, HANDLER_ON, `${f} gera handler inline`);
    assert.doesNotMatch(s, /style\s*=\s*["']/, `${f} gera style= no markup`);
    assert.doesNotMatch(s, /\.style\.cssText\b/, `${f} usa .style.cssText inline`);
    assert.doesNotMatch(s, /createElement\(['"]style['"]\)/, `${f} cria <style> dinamicamente`);
    assert.doesNotMatch(s, /setAttribute\(['"]style['"]/, `${f} usa setAttribute('style')`);
  }
});

test('CSP: arquivos locais referenciados por HTML existem no disco', () => {
  for (const f of arquivos('.html')) {
    const h = lerArq(f);
    const refs = [...h.matchAll(/(?:src|href)="([^"#?]+)"/g)].map((m) => m[1]);
    for (const ref of refs) {
      if (/^(https?:|\/\/|data:|mailto:|tel:|#)/.test(ref)) continue;
      if (/\.(html|js|css|woff2|png|jpg|svg|ico)$/.test(ref)) {
        assert.ok(fs.existsSync(path.join(PUBLIC, ref)), `${f} referencia ${ref}, que não existe`);
      }
    }
  }
});

test('ações: todo data-acao usado na marcação tem handler registrado em FGAcoes.registrar', () => {
  const usados = new Set();
  const reAcao = /data-acao(?:-change|-tecla)?="([\w]+)"/g;
  for (const f of arquivos('.js')) {
    if (f === 'fg-acoes.js') continue; // o próprio mecanismo documenta o formato com "nome"
    for (const m of lerArq(f).matchAll(reAcao)) usados.add(m[1]);
  }
  for (const f of arquivos('.html')) {
    for (const m of lerArq(f).matchAll(reAcao)) usados.add(m[1]);
  }
  assert.ok(usados.size >= 10, 'esperava várias ações de delegação');

  const registrados = new Set();
  for (const f of arquivos('.js')) {
    const s = lerArq(f);
    for (const bloco of s.matchAll(/FGAcoes\.registrar\(\s*(\{[\s\S]*?\})\s*\)/g)) {
      for (const k of bloco[1].matchAll(/(\w+):\s*\(/g)) registrados.add(k[1]);
    }
  }
  for (const nome of usados) {
    assert.ok(registrados.has(nome), `ação "${nome}" usada na marcação mas não registrada`);
  }
});
