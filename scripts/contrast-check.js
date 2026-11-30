#!/usr/bin/env node
/*
  Contraste WCAG 2.x — paleta única do FitGesty (ADR-013).
  Lê os tokens --fg-* de frontend/public/design-tokens.css:
    :root (tema claro), body.dark-theme (tema escuro).
  Categorias: REQ = obrigatório (falha = exit 1); VETADO = par proibido, deve reprovar;
  INFO = informativo (não bloqueia).
*/
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'frontend', 'public', 'design-tokens.css');
const css = fs.readFileSync(FILE, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function blocos(texto) {
  const out = {};
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(texto))) {
    const seletoresLista = m[1].split(',').map(s => s.trim()).filter(Boolean);
    const decl = {};
    const dre = /--fg-([a-z0-9-]+)\s*:\s*([^;]+);/g;
    let d;
    while ((d = dre.exec(m[2]))) {
      if (!(d[1] in decl)) decl[d[1]] = d[2].replace(/!important/g, '').trim();
    }
    if (Object.keys(decl).length) {
      for (const seletor of seletoresLista) {
        out[seletor] = Object.assign(out[seletor] || {}, decl);
      }
    }
  }
  return out;
}

const seletores = blocos(css);
const base = seletores[':root'] || {};
const temas = {
  claro: base,
  escuro: Object.assign({}, base, seletores['body.dark-theme'] || {})
};

function resolver(mapa, nome, prof = 0) {
  const v = mapa[nome];
  if (v === undefined) throw new Error('token --fg-' + nome + ' não definido');
  const r = /^var\(--fg-([a-z0-9-]+)\)$/.exec(v);
  if (r && prof < 8) return resolver(mapa, r[1], prof + 1);
  return v;
}

function cor(str) {
  const s = str.trim().toLowerCase();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
  }
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const p = m[1].split(',').map(x => parseFloat(x));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  throw new Error('cor não suportada: ' + str);
}

function sobre(c, fundo) {
  return {
    r: c.r * c.a + fundo.r * (1 - c.a),
    g: c.g * c.a + fundo.g * (1 - c.a),
    b: c.b * c.a + fundo.b * (1 - c.a),
    a: 1
  };
}

function luminancia(c) {
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}

function razao(a, b) {
  const [alta, baixa] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (alta + 0.05) / (baixa + 0.05);
}

const linhas = [];
function add(cat, lim, tema, label, fgNome, bgNome) {
  const mapa = temas[tema];
  const sup = cor(resolver(mapa, 'surface'));
  const rawBg = cor(resolver(mapa, bgNome));
  const bg = rawBg.a < 1 ? sobre(rawBg, sup) : rawBg;
  const fg = sobre(cor(resolver(mapa, fgNome)), bg);
  const r = razao(fg, bg);
  linhas.push({ cat, tema, label, fg: resolver(mapa, fgNome), bg: resolver(mapa, bgNome), r, lim, ok: r >= lim });
}

// Texto claro sobre a foto escurecida da LP (Onda 13, ADR-016). Pior caso: pixel BRANCO da foto
// debaixo da parte mais clara da camada marinho (--fg-veil-min, lida de landing.css, fonte única).
// A LP usa só o tema claro (body.light-theme), então o par é calculado nele.
const LANDING = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'landing.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
function veuMinimo(nome) {
  const m = new RegExp('\\.lp-parallax--' + nome + '\\s*\\{[^}]*--fg-veil-min:\\s*([0-9.]+)%').exec(LANDING);
  if (!m) throw new Error('--fg-veil-min de .lp-parallax--' + nome + ' não encontrado em landing.css');
  return parseFloat(m[1]) / 100;
}
function addVeu(nome, label, fgNome, lim) {
  const mapa = temas.claro;
  const alfa = veuMinimo(nome);
  const band = cor(resolver(mapa, 'band'));
  const bg = sobre({ r: band.r, g: band.g, b: band.b, a: alfa }, { r: 255, g: 255, b: 255, a: 1 });
  const fg = sobre(cor(resolver(mapa, fgNome)), bg);
  const r = razao(fg, bg);
  linhas.push({ cat: 'REQ', tema: 'claro', label: label + ' × véu ' + nome + ' sobre branco', fg: resolver(mapa, fgNome), bg: 'band ' + Math.round(alfa * 100) + '% s/ #FFF', r, lim, ok: r >= lim });
}

const SUPERFICIES = ['bg', 'surface', 'surface-muted'];

// Pares de cada tema como lista plana [limite, rótulo, texto, fundo]: uma única passada por
// tema (custo linear nos pares), sem laços aninhados.
const cruzar = (textos, fundos) => textos.flatMap(f => fundos.map(s => [f, s]));
function paresDoTema() {
  const pares = [];
  const req = (lim, label, fgNome, bgNome) => pares.push(['REQ', lim, label, fgNome, bgNome]);
  for (const [f, s] of cruzar(['text', 'text-sec', 'text-muted', 'primary'], SUPERFICIES)) req(4.5, 'fg-' + f + ' × fg-' + s, f, s);
  for (const s of ['primary', 'primary-hover']) req(4.5, 'fg-on-primary × fg-' + s, 'on-primary', s);
  req(4.5, 'fg-on-primary × fg-danger (botão Excluir)', 'on-primary', 'danger');
  req(4.5, 'fg-on-band × fg-band', 'on-band', 'band');
  req(4.5, 'fg-on-band-sec × fg-band', 'on-band-sec', 'band');
  for (const f of ['success', 'danger', 'warning']) {
    for (const s of ['surface', 'surface-muted', f + '-soft']) req(4.5, 'fg-' + f + ' × fg-' + s, f, s);
  }
  req(4.5, 'fg-primary × fg-primary-soft', 'primary', 'primary-soft');
  for (const s of SUPERFICIES) req(3.0, 'fg-border-strong × fg-' + s, 'border-strong', s);
  for (const s of ['bg', 'surface', 'band']) req(3.0, 'fg-focus-ring × fg-' + s, 'focus-ring', s);
  pares.push(['INFO', 3.0, 'fg-border × fg-surface (decorativo)', 'border', 'surface']);
  return pares;
}
const PARES = paresDoTema();
for (const tema of Object.keys(temas)) {
  for (const [cat, lim, label, fgNome, bgNome] of PARES) add(cat, lim, tema, label, fgNome, bgNome);
}
for (const nome of ['hero', 'faixa']) {
  addVeu(nome, 'fg-on-band', 'on-band', 4.5);
  addVeu(nome, 'fg-on-band-sec', 'on-band-sec', 4.5);
  addVeu(nome, 'fg-on-band (anel de foco)', 'on-band', 3.0);
}
add('VETADO', 4.5, 'claro', 'fg-accent-sky × fg-surface (proibido como texto)', 'accent-sky', 'surface');

const pad = (s, n) => String(s).padEnd(n);
console.log('Contraste WCAG 2.x — paleta única FitGesty (ADR-013) — fonte: frontend/public/design-tokens.css');
console.log('Limiares: texto 4.5 | UI/borda/foco 3.0\n');
console.log(pad('CAT', 8) + pad('TEMA', 8) + pad('PAR', 54) + pad('FG', 22) + pad('BG', 22) + pad('RAZÃO', 9) + pad('LIM', 5) + 'RESULTADO');
for (const l of linhas) {
  let res;
  if (l.cat === 'VETADO') res = l.ok ? 'PASS (vetado: a regra não detecta o problema)' : 'FAIL (esperado: uso vetado)';
  else if (l.cat === 'INFO') res = l.ok ? 'PASS (info)' : 'FAIL (info, não exigido)';
  else res = l.ok ? 'PASS' : 'FAIL';
  console.log(pad(l.cat, 8) + pad(l.tema, 8) + pad(l.label, 54) + pad(l.fg, 22) + pad(l.bg, 22) + pad(l.r.toFixed(2) + ':1', 9) + pad(l.lim, 5) + res);
}

const req = linhas.filter(l => l.cat === 'REQ');
const falhas = req.filter(l => !l.ok);
console.log('\nObrigatórios: ' + (req.length - falhas.length) + '/' + req.length + ' PASS, ' + falhas.length + ' FAIL.');
console.log('RESULTADO GERAL: ' + (falhas.length === 0 ? 'PASS' : 'FAIL'));
process.exit(falhas.length === 0 ? 0 : 1);
