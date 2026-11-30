/*
  Onda 13 — landing page: fundo fotográfico com parallax (hero + faixa do meio),
  legibilidade sobre a foto (camada marinho) e tipografia dos números e selos.
  Testes estáticos: não sobem servidor.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RAIZ = path.join(__dirname, '..');
const PUBLIC = path.join(RAIZ, 'frontend', 'public');
const ler = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');

const html = ler('index.html');
const css = ler('landing.css');
const js = ler('lp-parallax.js');

// Remove comentários /* */ para não confundir o que é regra com o que é explicação.
const semComentarios = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const cssLimpo = semComentarios(css);
const jsLimpo = semComentarios(js).replace(/^\s*\/\/.*$/gm, '');

function imagens() {
  return [...html.matchAll(/<img\b[^>]*class="[^"]*\blp-parallax-img\b[^"]*"[^>]*>/g)].map((m) => m[0]);
}
const attr = (tag, nome) => {
  const m = new RegExp('\\s' + nome + '="([^"]*)"').exec(tag);
  return m ? m[1] : null;
};

// ── Marcação ────────────────────────────────────────────────────────────────

test('feliz: index.html tem duas faixas fotográficas com img real, width/height, srcset e alt vazio', () => {
  const imgs = imagens();
  assert.equal(imgs.length, 2, 'esperava exatamente 2 imagens de parallax (hero e faixa do meio)');
  for (const tag of imgs) {
    assert.ok(Number(attr(tag, 'width')) >= 960, 'width ausente: ' + tag);
    assert.ok(Number(attr(tag, 'height')) >= 600, 'height ausente: ' + tag);
    assert.match(attr(tag, 'srcset') || '', /-960\.jpg 960w,\s*assets\/lp\/[\w-]+\.jpg 1920w/, 'srcset 960w/1920w ausente');
    assert.equal(attr(tag, 'sizes'), '100vw');
    assert.equal(attr(tag, 'alt'), '', 'imagem decorativa precisa de alt=""');
    assert.match(attr(tag, 'src') || '', /^assets\/lp\/[\w-]+\.jpg$/);
  }
});

test('feliz: contêiner do parallax é aria-hidden e marcado para o script', () => {
  const conteineres = [...html.matchAll(/<div\b[^>]*class="[^"]*\blp-parallax\b[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.equal(conteineres.length, 2);
  for (const tag of conteineres) {
    assert.match(tag, /aria-hidden="true"/);
    assert.match(tag, /data-lp-parallax/);
  }
});

test('borda: fetchpriority="high" só no hero e loading="lazy" só na faixa do meio', () => {
  const [hero, faixa] = imagens();
  assert.match(hero, /hero-academia/);
  assert.equal(attr(hero, 'fetchpriority'), 'high');
  assert.equal(attr(hero, 'decoding'), 'async');
  assert.equal(attr(hero, 'loading'), null, 'o hero não pode ser lazy');
  assert.match(faixa, /faixa-academia/);
  assert.equal(attr(faixa, 'loading'), 'lazy');
  assert.equal(attr(faixa, 'fetchpriority'), null);
  assert.equal((html.match(/<img\b[^>]*fetchpriority="high"/g) || []).length, 1);
  assert.equal((html.match(/<img\b[^>]*loading="lazy"/g) || []).length, 1);
});

test('borda: preload do hero com imagesrcset no head', () => {
  const head = html.slice(0, html.indexOf('</head>'));
  assert.match(head, /<link\s+rel="preload"\s+as="image"[^>]*imagesrcset="assets\/lp\/hero-academia-960\.jpg 960w,\s*assets\/lp\/hero-academia\.jpg 1920w"[^>]*imagesizes="100vw"/);
});

test('feliz: a faixa do meio fica entre Produto e Planos, com um botão que abre o atendimento', () => {
  const iProduto = html.indexOf('id="produto"');
  const iFaixa = html.indexOf('lp-parallax--faixa');
  const iPlanos = html.indexOf('id="planos"');
  assert.ok(iProduto > 0 && iFaixa > iProduto && iPlanos > iFaixa, 'faixa fora do lugar');
  const secao = html.slice(html.lastIndexOf('<section', iFaixa), html.indexOf('</section>', iFaixa));
  assert.match(secao, /<button[^>]*data-cta-context="demonstracao"[^>]*>\s*Agendar demonstração grátis\s*<\/button>/);
});

test('borda: o hero usa a foto e não sobra o fundo em grade antigo', () => {
  const hero = html.slice(html.indexOf('id="hero"'), html.indexOf('class="lp-strip"'));
  assert.match(hero, /lp-parallax--hero/);
  assert.doesNotMatch(hero, /lp-hero-backdrop|lp-hero-grain/);
});

test('erro: sem style=, sem <style> e o script novo é carregado sem inline', () => {
  assert.doesNotMatch(html, /\sstyle\s*=/i);
  assert.doesNotMatch(html, /<style[\s>]/i);
  assert.match(html, /<script src="lp-parallax\.js" defer><\/script>/);
});

// ── Script ──────────────────────────────────────────────────────────────────

test('feliz: lp-parallax.js usa rAF, IntersectionObserver, listener passivo e o matchMedia de movimento reduzido', () => {
  assert.match(jsLimpo, /requestAnimationFrame/);
  assert.match(jsLimpo, /IntersectionObserver/);
  assert.match(jsLimpo, /\{\s*passive:\s*true\s*\}/);
  assert.match(jsLimpo, /matchMedia\(\s*'\(prefers-reduced-motion: reduce\)'\s*\)/);
  assert.match(jsLimpo, /style\.setProperty\(\s*'--fg-parallax-y'/);
});

test('erro: lp-parallax.js não usa setInterval, cssText, background-attachment nem top/left/margin animados', () => {
  assert.doesNotMatch(jsLimpo, /setInterval/);
  assert.doesNotMatch(jsLimpo, /cssText/);
  assert.doesNotMatch(jsLimpo, /background-attachment/);
  assert.doesNotMatch(jsLimpo, /style\.(top|left|margin\w*|backgroundPosition)\b/);
  assert.doesNotMatch(jsLimpo, /console\./);
});

test('borda: movimento reduzido encerra o script antes de registrar o listener de rolagem', () => {
  const iChecagem = jsLimpo.search(/\.matches/);
  const iScroll = jsLimpo.indexOf("addEventListener('scroll'");
  assert.ok(iChecagem > 0 && iScroll > iChecagem, 'a checagem de movimento reduzido deve vir antes do listener');
});

// ── CSS ─────────────────────────────────────────────────────────────────────

test('feliz: landing.css desliga o transform com prefers-reduced-motion e anima só transform', () => {
  const bloco = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(cssLimpo);
  assert.ok(bloco, 'bloco de movimento reduzido ausente');
  assert.match(bloco[1], /\.lp-parallax-img\s*\{[^}]*transform:\s*none/);
  assert.match(cssLimpo, /\.lp-parallax-img\s*\{[^}]*translate3d\(0,\s*var\(--fg-parallax-y,\s*0px\),\s*0\)/);
  assert.doesNotMatch(cssLimpo, /background-attachment/);
  assert.equal((cssLimpo.match(/will-change/g) || []).length <= 2, true, 'will-change só na imagem em movimento');
});

test('borda: a camada de brilho reduzido sai do marinho --fg-band e fica entre 78% e 90% onde há texto', () => {
  assert.match(cssLimpo, /\.lp-parallax::after\s*\{[^}]*color-mix\(in srgb,\s*var\(--fg-band\)/);
  for (const nome of ['hero', 'faixa']) {
    const m = new RegExp('\\.lp-parallax--' + nome + '\\s*\\{[^}]*--fg-veil-min:\\s*([\\d.]+)%;[^}]*--fg-veil-max:\\s*([\\d.]+)%').exec(cssLimpo);
    assert.ok(m, 'veil ausente em ' + nome);
    assert.ok(Number(m[1]) >= 78 && Number(m[2]) <= 90 && Number(m[1]) <= Number(m[2]), 'veil fora de 78%-90% em ' + nome);
  }
});

test('erro: só tokens, sem hex literal em landing.css nem em lp-parallax.js', () => {
  assert.doesNotMatch(cssLimpo, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(jsLimpo, /#[0-9a-fA-F]{3,8}\b/);
});

test('feliz: a faixa marinho abaixo do hero virou clara (não se funde com a foto escura)', () => {
  const regra = /\.lp-strip\s*\{([^}]*)\}/.exec(cssLimpo);
  assert.ok(regra);
  assert.doesNotMatch(regra[1], /--fg-band/);
  assert.match(regra[1], /background:\s*var\(--fg-surface\)/);
});

// ── Tipografia ──────────────────────────────────────────────────────────────

test('feliz: landing.css e lead-bot.css não usam mais a fonte monoespaçada', () => {
  assert.doesNotMatch(cssLimpo, /--fg-font-mono/);
  assert.doesNotMatch(semComentarios(ler('lead-bot.css')), /--fg-font-mono/);
});

test('feliz: "Em breve" e sua descrição usam a fonte do texto corrido', () => {
  for (const seletor of ['lp-soon-badge', 'lp-soon-desc']) {
    const m = new RegExp('\\.' + seletor + '\\s*\\{([^}]*)\\}').exec(cssLimpo);
    assert.ok(m, seletor + ' ausente');
    assert.match(m[1], /font-family:\s*var\(--fg-font-body\)/, seletor + ' sem a fonte do corpo');
  }
});

test('feliz: números de destaque usam a fonte display com algarismos alinhados à linha', () => {
  for (const seletor of ['lp-card-index', 'lp-step-num', 'lp-kicker-num']) {
    const m = new RegExp('\\.' + seletor + '\\s*\\{([^}]*)\\}').exec(cssLimpo);
    assert.ok(m, seletor + ' ausente');
    assert.match(m[1], /font-family:\s*var\(--fg-font-display\)/);
    assert.match(m[1], /font-variant-numeric:\s*lining-nums proportional-nums/);
    assert.match(m[1], /letter-spacing:\s*-/);
  }
});

test('borda: a numeração é a mesma em toda a LP (sem zero à esquerda)', () => {
  assert.doesNotMatch(html, /class="lp-(card-index|step-num|kicker-num)">0\d</);
  assert.equal((html.match(/class="lp-kicker-num">\d</g) || []).length, 6);
});

// ── Imagens ─────────────────────────────────────────────────────────────────

test('feliz: as 4 imagens existem e respeitam o orçamento de peso', () => {
  const orcamento = {
    'hero-academia.jpg': 260, 'faixa-academia.jpg': 260,
    'hero-academia-960.jpg': 120, 'faixa-academia-960.jpg': 120
  };
  for (const [arq, limiteKb] of Object.entries(orcamento)) {
    const caminho = path.join(PUBLIC, 'assets', 'lp', arq);
    assert.ok(fs.existsSync(caminho), arq + ' não existe');
    const kb = fs.statSync(caminho).size / 1024;
    assert.ok(kb <= limiteKb, arq + ' pesa ' + kb.toFixed(0) + ' KB (limite ' + limiteKb + ' KB)');
  }
});

// ── Contraste ───────────────────────────────────────────────────────────────

test('feliz: contrast-check registra o texto claro sobre a foto escurecida (pior caso: pixel branco) e passa', () => {
  const r = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'contrast-check.js')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /RESULTADO GERAL: PASS/);
  for (const nome of ['hero', 'faixa']) {
    assert.match(r.stdout, new RegExp('fg-on-band × véu ' + nome + ' sobre branco'));
    assert.match(r.stdout, new RegExp('fg-on-band-sec × véu ' + nome + ' sobre branco'));
  }
});

// Revisão do fundador (2026-11-30): sem texto duplicado na LP e sem promessa de tempo não verificada.
test('copy: nenhum título (h1/h2/h3/faixa) repetido e nenhuma promessa de "em 1 minuto" na LP', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'index.html'), 'utf8');
  const titulos = [...html.matchAll(/<(h[1-3]|p class="lp-faixa-title")[^>]*>([^<]+)</g)].map((m) => m[2].trim());
  const repetidos = titulos.filter((t, i) => titulos.indexOf(t) !== i);
  assert.deepEqual(repetidos, [], `títulos repetidos: ${repetidos.join(' | ')}`);
  assert.doesNotMatch(html, /em 1 minuto/i, 'a LP não pode prometer tempo sem verificação');
});
