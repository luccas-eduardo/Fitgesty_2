/*
  Testes da Onda 3A: Bot do Consultor B2B, POST /api/leads/capturar, persistência
  em leads_demonstracao (sem dupla codificação) e exibição escapada no SuperAdmin.
  Executa in-process com FITGESTY_LOCAL_DB=1 e arquivo temporário isolado.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-leads-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-leads@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-leads-12345';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const vm = require('node:vm');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-leads-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

let ipSeq = 100;
const novoIp = () => `10.1.0.${++ipSeq}`;

function call(method, url, { token, body, ip = novoIp() } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = Readable.from(payload ? [Buffer.from(payload)] : []);
    req.method = method;
    req.url = url;
    req.socket = { remoteAddress: ip };
    req.headers = { host: 'localhost:3000', 'content-type': 'application/json' };
    if (token) req.headers.authorization = `Bearer ${token}`;

    const res = {
      req,
      _headers: {},
      setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
      getHeader(k) { return this._headers[k.toLowerCase()]; },
      writeHead(status, h = {}) {
        this.status = status;
        for (const [k, v] of Object.entries(h)) this._headers[k.toLowerCase()] = v;
      },
      end(data) {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch { /* não-JSON */ }
        resolve({ status: this.status, headers: this._headers, body: parsed, raw: data });
      }
    };
    server.emit('request', req, res);
    setTimeout(() => reject(new Error(`timeout ${method} ${url}`)), 5000).unref();
  });
}

function leadValido(overrides = {}) {
  return {
    nome: 'Carlos Henrique Souza',
    whatsapp: '(00) 90000-0001',
    email: 'carlos@academiateste.com.br',
    situacao_negocio: 'Já está em funcionamento',
    tamanho_alunos: '200 a 1.000 alunos',
    modalidades: ['Musculação', 'Funcional / Cross'],
    objetivo: 'Gestão financeira & redução de churn',
    nome_academia: 'Academia Força & Movimento',
    cidade: 'Campo Grande - MS',
    observacao: 'Precisamos integrar catraca e melhorar retenção.',
    consentimento_lgpd: true,
    metadata: {
      originUrl: 'http://localhost:3000/?utm_source=instagram&utm_campaign=b2b_2026',
      device: 'desktop',
      utms: { source: 'instagram', campaign: 'b2b_2026' }
    },
    ...overrides
  };
}

let superToken;

before(async () => {
  await db.initDb();
  const res = await call('POST', '/api/login', {
    body: { email: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD }
  });
  assert.equal(res.status, 200);
  superToken = res.body.token;
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  resetRateLimits();
});

// ══════════════════════════════════════════════════════════════════════════
// 1. BACKEND: HAPPY PATH, BORDAS, VALIDAÇÕES E SEM DUPLA CODIFICAÇÃO
// ══════════════════════════════════════════════════════════════════════════
test('feliz: POST /api/leads/capturar persiste todos os campos e superadmin lista via GET /api/leads', async () => {
  const payload = leadValido();
  const cap = await call('POST', '/api/leads/capturar', { body: payload });
  assert.equal(cap.status, 201);
  assert.equal(cap.body.ok, true);
  assert.ok(cap.body.leadId);

  const listaRes = await call('GET', '/api/leads', { token: superToken });
  assert.equal(listaRes.status, 200);
  const salvo = listaRes.body.find(l => l.id === cap.body.leadId);
  assert.ok(salvo, 'lead deve aparecer no GET /api/leads do superadmin');

  assert.equal(salvo.nome, 'Carlos Henrique Souza');
  assert.equal(salvo.whatsapp, '00900000001');
  assert.equal(salvo.email, 'carlos@academiateste.com.br');
  assert.equal(salvo.situacao_negocio, 'Já está em funcionamento');
  assert.equal(salvo.tamanho_alunos, '200 a 1.000 alunos');
  assert.deepEqual(salvo.modalidades, ['Musculação', 'Funcional / Cross']);
  assert.equal(salvo.objetivo, 'Gestão financeira & redução de churn');
  assert.equal(salvo.nome_academia, 'Academia Força & Movimento');
  assert.equal(salvo.cidade, 'Campo Grande - MS');
  assert.equal(salvo.observacao, 'Precisamos integrar catraca e melhorar retenção.');
  assert.equal(salvo.consentimento_lgpd, true);
  assert.ok(salvo.consentimento_em && !Number.isNaN(Date.parse(salvo.consentimento_em)));
  assert.equal(salvo.utm_source, 'instagram');
  assert.equal(salvo.utm_campaign, 'b2b_2026');
  assert.equal(salvo.dispositivo, 'desktop');
  assert.equal(salvo.status, 'novo');

  const upd = await call('PUT', `/api/leads/${salvo.id}`, { token: superToken, body: { status: 'em_contato' } });
  assert.equal(upd.status, 200);
  const listaAtualizada = (await call('GET', '/api/leads', { token: superToken })).body;
  assert.equal(listaAtualizada.find(l => l.id === salvo.id).status, 'em_contato');

  // ADR-014: lead de dono que não fechou fica "aguardando retorno"; status inventado é 400.
  const aguardando = await call('PUT', `/api/leads/${salvo.id}`, { token: superToken, body: { status: 'aguardando_retorno' } });
  assert.equal(aguardando.status, 200);
  const inventado = await call('PUT', `/api/leads/${salvo.id}`, { token: superToken, body: { status: 'arquivado' } });
  assert.equal(inventado.status, 400);
});

test('borda: sem opcionais, 1 e 9 modalidades, WhatsApp 10 e 11 dígitos normalizados', async () => {
  const todasModalidades = [
    'Musculação', 'Funcional / Cross', 'Pilates', 'Lutas',
    'Bike Indoor', 'Yoga', 'Natação', 'Dança', 'Outras'
  ];

  const rMin = await call('POST', '/api/leads/capturar', {
    body: leadValido({
      whatsapp: '(00) 3000-0002',
      situacao_negocio: 'Vou inaugurar',
      tamanho_alunos: 'Até 200 alunos',
      modalidades: ['Pilates'],
      objetivo: 'Captação de alunos',
      nome_academia: undefined,
      cidade: '',
      observacao: '   ',
      segmento: undefined
    })
  });
  assert.equal(rMin.status, 201);

  const rMax = await call('POST', '/api/leads/capturar', {
    body: leadValido({
      whatsapp: '00 90000-0003',
      tamanho_alunos: 'Mais de 1.000 alunos ou rede',
      modalidades: todasModalidades,
      objetivo: 'Portal do aluno'
    })
  });
  assert.equal(rMax.status, 201);

  const lista = (await call('GET', '/api/leads', { token: superToken })).body;
  const leadMin = lista.find(l => l.id === rMin.body.leadId);
  const leadMax = lista.find(l => l.id === rMax.body.leadId);

  assert.equal(leadMin.whatsapp, '0030000002');
  assert.deepEqual(leadMin.modalidades, ['Pilates']);
  assert.equal(leadMin.nome_academia, null);
  assert.equal(leadMin.cidade, null);
  assert.equal(leadMin.observacao, null);
  assert.equal(leadMin.segmento, null);

  assert.equal(leadMax.whatsapp, '00900000003');
  assert.equal(leadMax.modalidades.length, 9);
});

test('borda: texto com <script> e & é gravado CRU no banco (sem dupla codificação)', async () => {
  const textoPerigoso = 'Academia <script>alert("xss")</script> & Cia';
  const obsPerigosa = 'Teste <img src=x onerror=alert(1)> & "aspas" \'simples\'';

  const cap = await call('POST', '/api/leads/capturar', {
    body: leadValido({
      nome: 'Ana & Marcos <Teste>',
      nome_academia: textoPerigoso,
      cidade: 'São José & Região',
      observacao: obsPerigosa
    })
  });
  assert.equal(cap.status, 201);

  const lista = (await call('GET', '/api/leads', { token: superToken })).body;
  const salvo = lista.find(l => l.id === cap.body.leadId);

  // Não pode conter entidades HTML já gravadas no banco!
  assert.equal(salvo.nome, 'Ana & Marcos <Teste>');
  assert.equal(salvo.nome_academia, textoPerigoso);
  assert.equal(salvo.cidade, 'São José & Região');
  assert.equal(salvo.observacao, obsPerigosa);
  assert.equal(salvo.objetivo, 'Gestão financeira & redução de churn');
  assert.doesNotMatch(salvo.nome_academia, /&lt;|&amp;|&quot;/);
});

test('erro: rejeita com 400 consentimento ausente, email inválido, listas fechadas, modalidades e limites', async () => {
  const casosInvalidos = [
    ['sem consentimento', leadValido({ consentimento_lgpd: false })],
    ['consentimento string "true"', leadValido({ consentimento_lgpd: 'true' })],
    ['consentimento ausente', (() => { const o = leadValido(); delete o.consentimento_lgpd; return o; })()],
    ['nome vazio', leadValido({ nome: '   ' })],
    ['nome > 120 chars', leadValido({ nome: 'A'.repeat(121) })],
    ['whatsapp < 10 dígitos', leadValido({ whatsapp: '(00) 9000-000' })],
    ['whatsapp > 11 dígitos', leadValido({ whatsapp: '5500900000000' })],
    ['email inválido', leadValido({ email: 'email-sem-arroba' })],
    ['situacao_negocio fora da lista', leadValido({ situacao_negocio: 'Franquia externa' })],
    ['tamanho_alunos fora da lista', leadValido({ tamanho_alunos: '50 alunos' })],
    ['objetivo fora da lista', leadValido({ objetivo: 'Outro objetivo qualquer' })],
    ['modalidades vazia', leadValido({ modalidades: [] })],
    ['modalidades não-array', leadValido({ modalidades: 'Musculação' })],
    ['modalidade desconhecida', leadValido({ modalidades: ['Musculação', 'Crossfit Inventado'] })],
    ['modalidade duplicada', leadValido({ modalidades: ['Musculação', 'Musculação'] })],
    ['nome_academia > 120 chars', leadValido({ nome_academia: 'X'.repeat(121) })],
    ['cidade > 80 chars', leadValido({ cidade: 'C'.repeat(81) })],
    ['observacao > 500 chars', leadValido({ observacao: 'O'.repeat(501) })]
  ];

  for (const [rotulo, body] of casosInvalidos) {
    const r = await call('POST', '/api/leads/capturar', { body });
    assert.equal(r.status, 400, `esperava 400 para "${rotulo}", veio ${r.status}: ${JSON.stringify(r.body)}`);
    assert.ok(r.body && typeof r.body.error === 'string' && r.body.error.length > 0);
  }
});

test('rate limit: 11ª requisição de captura no mesmo IP retorna 429', async () => {
  const ip = novoIp();
  const payload = leadValido();
  for (let i = 0; i < 10; i += 1) {
    const r = await call('POST', '/api/leads/capturar', { body: payload, ip });
    assert.equal(r.status, 201);
  }
  const r11 = await call('POST', '/api/leads/capturar', { body: payload, ip });
  assert.equal(r11.status, 429);
  assert.ok(r11.headers['retry-after']);
});

// ══════════════════════════════════════════════════════════════════════════
// 2. SUPERADMIN RENDERER: EXIBE TODOS OS CAMPOS E ESCAPA XSS SEM DUPLA CODIFICAÇÃO
// ══════════════════════════════════════════════════════════════════════════
test('superadmin: tabela de leads renderiza texto cru com escape seguro (sem XSS nem &amp;amp;)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../frontend/public/superadmin-leads.js'), 'utf8');

  function makeEl(tag) {
    const el = {
      tagName: String(tag).toUpperCase(),
      children: [],
      attributes: {},
      className: '',
      type: '',
      value: '',
      disabled: false,
      _textContent: '',
      _listeners: {},
      dataset: {},
      style: {},
      classList: {
        _set: new Set(),
        add(...c) { c.forEach(x => this._set.add(x)); el.className = Array.from(this._set).join(' '); },
        remove(...c) { c.forEach(x => this._set.delete(x)); el.className = Array.from(this._set).join(' '); },
        toggle(c, f) {
          const on = f === undefined ? !this._set.has(c) : Boolean(f);
          if (on) this._set.add(c); else this._set.delete(c);
          el.className = Array.from(this._set).join(' ');
          return on;
        },
        contains(c) { return this._set.has(c); }
      },
      setAttribute(k, v) {
        this.attributes[k] = String(v);
        if (k === 'href') this.href = String(v);
      },
      getAttribute(k) { return this.attributes[k] ?? null; },
      appendChild(child) { this.children.push(child); return child; },
      addEventListener(ev, fn) { (this._listeners[ev] ||= []).push(fn); }
    };
    Object.defineProperty(el, 'textContent', {
      get() {
        return this._textContent + this.children.map(c => c.textContent).join(' ');
      },
      set(v) {
        this._textContent = String(v ?? '');
        this.children = [];
      }
    });
    Object.defineProperty(el, 'innerHTML', {
      get() { return ''; },
      set(v) {
        if (v === '') { this.children = []; this._textContent = ''; }
        else throw new Error('Renderer de leads não deve atribuir HTML dinâmico via innerHTML');
      }
    });
    return el;
  }

  const sandbox = {
    window: {},
    document: { createElement: (t) => makeEl(t) }
  };
  sandbox.window.document = sandbox.document;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'superadmin-leads.js' });

  const tbody = makeEl('tbody');
  const leadXss = {
    id: 'lead-1',
    nome: 'Carlos & <script>alert(1)</script>',
    whatsapp: '00900000001',
    email: 'carlos@teste.com',
    situacao_negocio: 'Já está em funcionamento',
    tamanho_alunos: '200 a 1.000 alunos',
    modalidades: ['Musculação', 'Pilates'],
    objetivo: 'Gestão financeira & redução de churn',
    nome_academia: 'Box <img src=x onerror=alert(9)>',
    cidade: 'Curitiba',
    observacao: 'Obs & detalhes "importantes"',
    status: 'novo',
    criado_em: '2026-11-29T10:00:00.000Z',
    utm_source: 'instagram'
  };

  sandbox.window.FGSuperAdminLeads.renderLeadsTable(tbody, [leadXss], { onStatusChange: () => {} });

  // Linha resumo + linha expansível de detalhes = 2 tr
  assert.equal(tbody.children.length, 2);
  const fullText = tbody.textContent;
  assert.match(fullText, /Carlos & <script>alert\(1\)<\/script>/);
  assert.doesNotMatch(fullText, /&amp;|&lt;/);
  assert.match(fullText, /carlos@teste\.com/);
  assert.match(fullText, /Já está em funcionamento/);
  assert.match(fullText, /200 a 1\.000 alunos/);
  assert.match(fullText, /Musculação/);
  assert.match(fullText, /Pilates/);
  assert.match(fullText, /Gestão financeira & redução de churn/);
  assert.match(fullText, /Box <img src=x onerror=alert\(9\)>/);
  assert.match(fullText, /Curitiba/);
  assert.match(fullText, /Obs & detalhes "importantes"/);

  // Verifica link seguro de WhatsApp
  function findLinks(node) {
    let found = node.tagName === 'A' ? [node] : [];
    for (const c of node.children) found = found.concat(findLinks(c));
    return found;
  }
  const links = findLinks(tbody);
  assert.equal(links[0].href, 'https://wa.me/5500900000001');
});

// ══════════════════════════════════════════════════════════════════════════
// 3. FRONTEND BOT: API, 10 ETAPAS, VOLTAR/CORRIGIR, LGPD E O QUE ACONTECE DEPOIS
// ══════════════════════════════════════════════════════════════════════════
test('bot: suporta open({contexto}), mount(el), 10 etapas, voltar/corrigir e bloco final', async () => {
  const botSrc = fs.readFileSync(path.join(__dirname, '../frontend/public/lead-bot.js'), 'utf8');

  function makeEl(tag = 'div') {
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      className: '',
      type: '',
      name: '',
      value: '',
      checked: false,
      disabled: false,
      placeholder: '',
      required: false,
      attributes: {},
      style: {},
      dataset: {},
      children: [],
      parentNode: null,
      _listeners: {},
      _text: '',
      classList: {
        _set: new Set(),
        add(...c) { c.forEach(x => this._set.add(x)); el.className = Array.from(this._set).join(' '); },
        remove(...c) { c.forEach(x => this._set.delete(x)); el.className = Array.from(this._set).join(' '); },
        toggle(c, f) {
          const on = f === undefined ? !this._set.has(c) : Boolean(f);
          if (on) this._set.add(c); else this._set.delete(c);
          el.className = Array.from(this._set).join(' ');
          return on;
        },
        contains(c) { return this._set.has(c); }
      },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      getAttribute(k) { return this.attributes[k] ?? null; },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      prepend(c) { c.parentNode = this; this.children.unshift(c); return c; },
      remove() {
        if (this.parentNode) {
          this.parentNode.children = this.parentNode.children.filter(x => x !== this);
        }
      },
      scrollIntoView() {},
      focus() {},
      addEventListener(ev, fn) { (this._listeners[ev] ||= []).push(fn); },
      dispatchEvent(evObj) {
        for (const fn of (this._listeners[evObj.type] || [])) fn(evObj);
      },
      click() { this.dispatchEvent({ type: 'click', preventDefault() {}, target: this }); },
      closest(sel) {
        if (sel === '[data-open-demo-chat]') return this.attributes['data-open-demo-chat'] !== undefined ? this : null;
        return null;
      },
      querySelectorAll(sel) {
        const res = [];
        const match = (n) => {
          if (sel.startsWith('.')) return (n.className || '').split(/\s+/).includes(sel.slice(1));
          if (sel.startsWith('#')) return n.id === sel.slice(1);
          return n.tagName === sel.toUpperCase();
        };
        const walk = (n) => {
          for (const c of n.children) { if (match(c)) res.push(c); walk(c); }
        };
        walk(this);
        return res;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    };
    Object.defineProperty(el, 'textContent', {
      get() { return this._text + this.children.map(c => c.textContent).join(' '); },
      set(v) { this._text = String(v ?? ''); this.children = []; }
    });
    Object.defineProperty(el, 'innerText', {
      get() { return el.textContent; },
      set(v) { el.textContent = v; }
    });
    Object.defineProperty(el, 'innerHTML', {
      get() { return ''; },
      set(v) {
        if (v === '') { this.children = []; this._text = ''; }
      }
    });
    return el;
  }

  const body = makeEl('body');
  const mountTarget = makeEl('div');
  mountTarget.id = 'consultor-slot';
  body.appendChild(mountTarget);

  const fetches = [];
  const win = {
    location: { href: 'http://localhost:3000/?utm_source=teste', search: '?utm_source=teste' },
    matchMedia: () => ({ matches: true }), // reduce motion -> 0ms typing
    addEventListener() {}
  };
  const doc = {
    readyState: 'complete',
    body,
    documentElement: makeEl('html'),
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    createTextNode: (t) => { const n = makeEl('#text'); n.textContent = t; return n; },
    getElementById: (id) => (id === 'consultor-slot' ? mountTarget : null),
    addEventListener() {}
  };
  const fetchMock = async (url, opts) => {
    fetches.push({ url, opts, parsed: JSON.parse(opts.body) });
    return { ok: true, status: 201, json: async () => ({ ok: true, leadId: 'lead-sim-1' }) };
  };

  const sandbox = {
    window: win,
    document: doc,
    navigator: { userAgent: 'Mozilla/5.0' },
    URLSearchParams,
    fetch: fetchMock,
    setTimeout,
    clearTimeout,
    Promise,
    Date
  };
  win.window = win;
  vm.createContext(sandbox);
  vm.runInContext(botSrc, sandbox, { filename: 'lead-bot.js' });

  const Bot = sandbox.window.FitGestyLeadBot;
  assert.equal(typeof Bot.open, 'function');
  assert.equal(typeof Bot.mount, 'function');

  // Testar contextos distintos antes de completar
  Bot.mount(mountTarget, { typingDelayMs: 0 });
  assert.ok(mountTarget.children.length > 0, 'mount deve renderizar dentro do elemento alvo');
  await new Promise(r => setImmediate(r));
  const msgConsultor = mountTarget.textContent;

  Bot.open({ contexto: 'demonstracao' });
  await new Promise(r => setImmediate(r));
  const msgDemo = mountTarget.textContent;
  assert.notEqual(msgConsultor, msgDemo, 'contexto demonstracao deve adaptar a mensagem inicial');
  assert.match(msgDemo, /funil|interesse|FitGesty/i);

  const findButton = (txt) => mountTarget.querySelectorAll('button').find(b => b.textContent.includes(txt));
  const submitInput = (val) => {
    const form = mountTarget.querySelector('form');
    const inp = mountTarget.querySelector('input');
    inp.value = val;
    form.dispatchEvent({ type: 'submit', preventDefault() {} });
  };

  // Etapa 1: Nome (mín 2 palavras) -> testar rejeição de 1 palavra primeiro
  submitInput('Carlos');
  await new Promise(r => setImmediate(r));
  assert.match(mountTarget.textContent, /nome e sobrenome|completo/i);
  submitInput('Carlos Souza');
  await new Promise(r => setImmediate(r));

  // Etapa 2: WhatsApp -> voltar para corrigir nome e avançar de novo
  const btnVoltar = findButton('Voltar');
  assert.ok(btnVoltar, 'deve oferecer botão para voltar e corrigir etapa anterior');
  btnVoltar.click();
  await new Promise(r => setImmediate(r));
  submitInput('Carlos Henrique Souza');
  await new Promise(r => setImmediate(r));

  submitInput('(00) 90000-0001');
  await new Promise(r => setImmediate(r));

  // Etapa 3: E-mail
  submitInput('carlos@academia.com');
  await new Promise(r => setImmediate(r));

  // Etapa 4: Situação
  findButton('Já está em funcionamento').click();
  await new Promise(r => setImmediate(r));

  // Etapa 5: Tamanho
  findButton('200 a 1.000 alunos').click();
  await new Promise(r => setImmediate(r));

  // Etapa 6: Modalidades (múltipla escolha + Continuar)
  findButton('Musculação').click();
  findButton('Pilates').click();
  findButton('Continuar').click();
  await new Promise(r => setImmediate(r));

  // Etapa 7: Objetivo
  findButton('Gestão financeira & redução de churn').click();
  await new Promise(r => setImmediate(r));

  // Etapa 8: Opcionais (preencher nome_academia e cidade)
  const optInputs = mountTarget.querySelectorAll('input');
  optInputs[0].value = 'Academia Força';
  optInputs[1].value = 'Campo Grande';
  mountTarget.querySelector('form').dispatchEvent({ type: 'submit', preventDefault() {} });
  await new Promise(r => setImmediate(r));

  // Etapa 9: Consentimento LGPD (bloqueia sem marcar; avança quando marcado)
  assert.match(mountTarget.textContent, /Seus dados serão usados apenas para este atendimento\. Você pode pedir a exclusão a qualquer momento\./);
  findButton('Revisar').click();
  await new Promise(r => setImmediate(r));
  assert.match(mountTarget.textContent, /consentimento/i);
  assert.equal(fetches.length, 0);

  const chk = mountTarget.querySelector('input');
  chk.checked = true;
  chk.dispatchEvent({ type: 'change' });
  findButton('Revisar').click();
  await new Promise(r => setImmediate(r));

  // Etapa 10: Resumo + Enviar e Corrigir
  assert.ok(findButton('Corrigir'), 'resumo deve ter botão Corrigir');
  assert.match(mountTarget.textContent, /Carlos Henrique Souza/);
  findButton('Enviar').click();
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));

  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].url, '/api/leads/capturar');
  const sent = fetches[0].parsed;
  assert.equal(sent.nome, 'Carlos Henrique Souza');
  assert.equal(sent.consentimento_lgpd, true);
  assert.deepEqual(sent.modalidades, ['Musculação', 'Pilates']);

  // Bloco pós-envio "O que acontece depois"
  const finalTxt = mountTarget.textContent;
  assert.match(finalTxt, /Solicitação confirmada com sucesso/);
  assert.match(finalTxt, /O que acontece depois/i);
  assert.match(finalTxt, /funil de atendimento/);
  assert.match(finalTxt, /Análise:\s+nossa equipe acompanha/);
  assert.match(finalTxt, /implantação/i);
  assert.match(finalTxt, /mensalidade/i);
  assert.match(finalTxt, /taxas/i);
});

test('proteção: LP e bot não disparam contato automático e demo/seed usam apenas DDD 00', () => {
  const pubDir = path.join(__dirname, '../frontend/public');
  const proibidos = /wa\.me|api\.whatsapp|whatsapp\.com|tel:|sms:|mailto:|window\.open|location\.(href\s*=|assign|replace)/i;
  // lead-bot.js (consultor B2B) abre o WhatsApp só após o clique em "Enviar pelo WhatsApp".
  const leadBot = fs.readFileSync(path.join(pubDir, 'lead-bot.js'), 'utf8');
  assert.match(leadBot, /https:\/\/wa\.me\/' \+ WHATSAPP_DESTINO/);
  assert.match(leadBot, /WHATSAPP_DESTINO = '5567984515275'/);
  for (const arq of ['lead-bot-aluno.js', 'landing.js', 'index.html']) {
    const caminho = path.join(pubDir, arq);
    if (!fs.existsSync(caminho)) continue;
    const conteudo = fs.readFileSync(caminho, 'utf8');
    assert.doesNotMatch(conteudo, proibidos, `${arq} não pode iniciar contato automático nem redirecionar`);
  }

  const dddReal = /\(?(?:1[1-9]|[2-9][0-9])\)?\s?9?[0-9]{4}-?[0-9]{4}/;
  for (const rel of ['../backend/routes/crud-routes.js', '../scripts/seed-local.js']) {
    const conteudo = fs.readFileSync(path.join(__dirname, rel), 'utf8');
    assert.doesNotMatch(conteudo, dddReal, `${rel} deve usar apenas telefones fictícios com DDD 00`);
  }
});
