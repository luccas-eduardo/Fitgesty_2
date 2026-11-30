/*
  Testes da Onda 3C: Funil de captação de alunos (plano Pro), busca por cidade,
  isolamento multi-tenant/IDOR, cidade/UF no superadmin, roteiro do aluno e painel admin.
  Executa in-process com FITGESTY_LOCAL_DB=1 e arquivo temporário isolado.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-captacao-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-cap@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-cap-12345';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const vm = require('node:vm');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-captacao-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

let ipSeq = 10;
const novoIp = () => `10.9.0.${++ipSeq}`;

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

let superToken;
let proA, tokenProA;
let proB, tokenProB;
let starterA, tokenStarterA;
let suspensaPro;
let proSemCidade;
let tokenAlunoA;

function pedidoAlunoValido(overrides = {}) {
  return {
    nome: 'Mariana Oliveira',
    whatsapp: '(00) 90000-0101',
    email: 'mariana@exemplo.com',
    cidade_informada: 'São Paulo',
    academia_id: proA.id,
    modalidades: ['Musculação', 'Pilates'],
    periodo_contato: 'Manhã',
    observacao: 'Prefiro horário antes das 9h.',
    consentimento_lgpd: true,
    metadata: { originUrl: 'http://localhost:3130/', device: 'mobile', utms: {} },
    ...overrides
  };
}

before(async () => {
  await db.initDb();
  superToken = (await call('POST', '/api/login', {
    body: { email: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD }
  })).body.token;

  proA = await db.createAcademyWithAdmin({
    academyName: 'Academia Pro Alfa',
    ownerName: 'Dono Pro A',
    ownerEmail: 'pro-a@teste.com',
    password: 'senha123',
    plan: 'Pro',
    cidade: 'São Paulo',
    uf: 'SP'
  });
  proB = await db.createAcademyWithAdmin({
    academyName: 'Academia Pro Beta',
    ownerName: 'Dono Pro B',
    ownerEmail: 'pro-b@teste.com',
    password: 'senha123',
    plan: 'Pro',
    cidade: 'Curitiba',
    uf: 'PR'
  });
  starterA = await db.createAcademyWithAdmin({
    academyName: 'Academia Starter Centro',
    ownerName: 'Dono Starter',
    ownerEmail: 'starter-a@teste.com',
    password: 'senha123',
    plan: 'Starter',
    cidade: 'São Paulo',
    uf: 'SP'
  });
  suspensaPro = await db.createAcademyWithAdmin({
    academyName: 'Academia Suspensa Pro',
    ownerName: 'Dono Suspensa',
    ownerEmail: 'suspensa@teste.com',
    password: 'senha123',
    plan: 'Pro',
    cidade: 'São Paulo',
    uf: 'SP'
  });
  await db.updateAcademyStatus(suspensaPro.id, 'Suspensa');

  proSemCidade = await db.createAcademyWithAdmin({
    academyName: 'Academia Sem Cidade',
    ownerName: 'Dono Sem Cidade',
    ownerEmail: 'semcidade@teste.com',
    password: 'senha123',
    plan: 'Pro'
  });

  await db.insertMemberWithLogin(proA.id, {
    name: 'Aluno Matriculado A',
    email: 'aluno-a@teste.com',
    password: 'senha123',
    phone: '(00) 90000-0202',
    status: 'Ativo'
  });

  tokenProA = (await call('POST', '/api/login', { body: { email: 'pro-a@teste.com', password: 'senha123' } })).body.token;
  tokenProB = (await call('POST', '/api/login', { body: { email: 'pro-b@teste.com', password: 'senha123' } })).body.token;
  tokenStarterA = (await call('POST', '/api/login', { body: { email: 'starter-a@teste.com', password: 'senha123' } })).body.token;
  tokenAlunoA = (await call('POST', '/api/login', { body: { email: 'aluno-a@teste.com', password: 'senha123' } })).body.token;
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  resetRateLimits();
});

test('feliz: busca academia Pro ativa, envia lead de aluno, dono lista e altera status', async () => {
  const busca = await call('GET', '/api/captacao/academias?cidade=S%C3%A3o%20Paulo');
  assert.equal(busca.status, 200);
  assert.ok(busca.body.some(a => a.id === proA.id && a.nome === 'Academia Pro Alfa' && a.uf === 'SP'));

  const env = await call('POST', '/api/captacao/aluno', { body: pedidoAlunoValido() });
  assert.equal(env.status, 201);
  assert.deepEqual(env.body, { ok: true });

  const lista = await call('GET', '/api/captacao/alunos', { token: tokenProA });
  assert.equal(lista.status, 200);
  assert.equal(lista.body.disponivel, true);
  const salvo = lista.body.leads.find(l => l.nome === 'Mariana Oliveira');
  assert.ok(salvo);
  assert.equal(salvo.whatsapp, '00900000101');
  assert.equal(salvo.periodo_contato, 'Manhã');
  assert.equal(salvo.status, 'novo');

  const upd = await call('PUT', `/api/captacao/alunos/${salvo.id}`, {
    token: tokenProA,
    body: { status: 'em_contato' }
  });
  assert.equal(upd.status, 200);
  assert.equal(upd.body.status, 'em_contato');

  // Decisão do fundador (ADR-014): lead que não virou cliente fica "aguardando retorno".
  const aguardando = await call('PUT', `/api/captacao/alunos/${salvo.id}`, {
    token: tokenProA,
    body: { status: 'aguardando_retorno' }
  });
  assert.equal(aguardando.status, 200);
  assert.equal(aguardando.body.status, 'aguardando_retorno');

  const inventado = await call('PUT', `/api/captacao/alunos/${salvo.id}`, {
    token: tokenProA,
    body: { status: 'arquivado' }
  });
  assert.equal(inventado.status, 400);
});

test('borda: busca ignora acentos/caixa, oculta Starter/Suspensa/sem cidade, limita campos e grava <script> cru', async () => {
  const busca = await call('GET', '/api/captacao/academias?cidade=sao%20paulo');
  assert.equal(busca.status, 200);
  const ids = busca.body.map(a => a.id);
  assert.ok(ids.includes(proA.id), 'sao paulo deve encontrar São Paulo');
  assert.ok(!ids.includes(starterA.id), 'Starter não deve aparecer');
  assert.ok(!ids.includes(suspensaPro.id), 'Suspensa não deve aparecer');
  assert.ok(!ids.includes(proSemCidade.id), 'sem cidade não deve aparecer');

  for (const item of busca.body) {
    assert.deepEqual(Object.keys(item).sort(), ['cidade', 'id', 'nome', 'uf']);
  }

  const vazia = await call('GET', '/api/captacao/academias?cidade=CidadeInexistenteXYZ');
  assert.equal(vazia.status, 200);
  assert.deepEqual(vazia.body, []);

  const nomeXss = 'Pedro <script>alert(1)</script> & Silva';
  const obsXss = 'Obs <img src=x> & "detalhes"';
  const envMin = await call('POST', '/api/captacao/aluno', {
    body: pedidoAlunoValido({
      nome: nomeXss,
      email: '',
      observacao: null,
      periodo_contato: 'Tarde'
    })
  });
  assert.equal(envMin.status, 201);

  const envObs = await call('POST', '/api/captacao/aluno', {
    body: pedidoAlunoValido({
      nome: 'Carla Testes',
      email: undefined,
      observacao: obsXss,
      periodo_contato: 'Noite'
    })
  });
  assert.equal(envObs.status, 201);

  const leads = (await call('GET', '/api/captacao/alunos', { token: tokenProA })).body.leads;
  const xssLead = leads.find(l => l.nome === nomeXss);
  assert.ok(xssLead);
  assert.equal(xssLead.email, null);
  assert.equal(xssLead.observacao, null);
  assert.doesNotMatch(xssLead.nome, /&lt;|&amp;/);

  const obsLead = leads.find(l => l.nome === 'Carla Testes');
  assert.equal(obsLead.observacao, obsXss);
});

test('erro: rejeita academia Starter/inativa/inexistente, campos inválidos, busca curta e rate limit', async () => {
  assert.equal((await call('GET', '/api/captacao/academias?cidade=a')).status, 400);

  const invalidos = [
    ['Starter', pedidoAlunoValido({ academia_id: starterA.id }), /indisponível/i],
    ['Suspensa', pedidoAlunoValido({ academia_id: suspensaPro.id }), /indisponível/i],
    ['Sem cidade', pedidoAlunoValido({ academia_id: proSemCidade.id }), /indisponível/i],
    ['Inexistente', pedidoAlunoValido({ academia_id: 'nao-existe' }), /indisponível/i],
    ['Sem LGPD', pedidoAlunoValido({ consentimento_lgpd: false }), /LGPD/i],
    ['Modalidade inválida', pedidoAlunoValido({ modalidades: ['Crossfit Inventado'] }), /modalidade/i],
    ['Período inválido', pedidoAlunoValido({ periodo_contato: 'Madrugada' }), /período/i]
  ];
  for (const [label, body, regex] of invalidos) {
    const r = await call('POST', '/api/captacao/aluno', { body });
    assert.equal(r.status, 400, `esperava 400 em ${label}, veio ${r.status}`);
    assert.match(r.body.error, regex);
  }

  const ip = novoIp();
  for (let i = 0; i < 10; i++) {
    const ok = await call('POST', '/api/captacao/aluno', { body: pedidoAlunoValido(), ip });
    assert.equal(ok.status, 201);
  }
  const r11 = await call('POST', '/api/captacao/aluno', { body: pedidoAlunoValido(), ip });
  assert.equal(r11.status, 429);
});

test('segurança: IDOR entre academias retorna 404, Starter vê disponivel=false, superadmin/aluno 403 e deleteAcademy limpa leads', async () => {
  const leadsA = (await call('GET', '/api/captacao/alunos', { token: tokenProA })).body.leads;
  const alvoA = leadsA[0];
  assert.ok(alvoA);

  // Dono da B não vê nem altera lead da A
  const listaB = await call('GET', '/api/captacao/alunos', { token: tokenProB });
  assert.equal(listaB.status, 200);
  assert.equal(listaB.body.disponivel, true);
  assert.equal(listaB.body.leads.length, 0);

  const idor = await call('PUT', `/api/captacao/alunos/${alvoA.id}`, {
    token: tokenProB,
    body: { status: 'descartado' }
  });
  assert.equal(idor.status, 404);

  // Starter recebe apenas disponivel: false e recebe 403 ao tentar PUT
  const starterRes = await call('GET', '/api/captacao/alunos', { token: tokenStarterA });
  assert.equal(starterRes.status, 200);
  assert.deepEqual(starterRes.body, { disponivel: false, plano: 'Starter' });
  const starterPut = await call('PUT', `/api/captacao/alunos/${alvoA.id}`, {
    token: tokenStarterA,
    body: { status: 'em_contato' }
  });
  assert.equal(starterPut.status, 403);

  // Superadmin e aluno recebem 403
  assert.equal((await call('GET', '/api/captacao/alunos', { token: superToken })).status, 403);
  assert.equal((await call('GET', '/api/captacao/alunos', { token: tokenAlunoA })).status, 403);
  assert.equal((await call('PUT', `/api/captacao/alunos/${alvoA.id}`, { token: superToken, body: { status: 'novo' } })).status, 403);

  // Superadmin cria e atualiza cidade/UF
  const criada = await call('POST', '/api/superadmin/academies', {
    token: superToken,
    body: {
      academyName: 'Academia Temporária Delete',
      ownerName: 'Dono Temp',
      ownerEmail: 'temp-del@teste.com',
      password: 'senha1234',
      plan: 'Pro',
      cidade: 'Dourados',
      uf: 'MS'
    }
  });
  assert.equal(criada.status, 201);
  assert.equal(criada.body.cidade, 'Dourados');
  assert.equal(criada.body.uf, 'MS');

  const ufInvalida = await call('PUT', `/api/superadmin/academies/${criada.body.id}`, {
    token: superToken,
    body: { cidade: 'Campinas', uf: 'XX' }
  });
  assert.equal(ufInvalida.status, 400);

  await call('POST', '/api/captacao/aluno', {
    body: pedidoAlunoValido({ academia_id: criada.body.id, cidade_informada: 'Dourados' })
  });
  assert.equal((await db.getStudentLeadsByAcademy(criada.body.id)).length, 1);

  await db.deleteAcademy(criada.body.id);
  assert.equal((await db.getStudentLeadsByAcademy(criada.body.id)).length, 0);
});

test('frontend: Passo 0 + roteiro completo do aluno (sem resultado e com resultado) + painel admin Starter/Pro', async () => {
  const alunoSrc = fs.readFileSync(path.join(__dirname, '../frontend/public/lead-bot-aluno.js'), 'utf8');
  const botSrc = fs.readFileSync(path.join(__dirname, '../frontend/public/lead-bot.js'), 'utf8');

  function makeEl(tag = 'div') {
    const el = {
      tagName: String(tag).toUpperCase(),
      children: [], _text: '', className: '', id: '', value: '', checked: false, hidden: false, style: {},
      attributes: {}, listeners: {},
      setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'id') this.id = String(v); },
      getAttribute(k) { return this.attributes[k] ?? null; },
      appendChild(c) { this.children.push(c); return c; },
      prepend(c) { this.children.unshift(c); return c; },
      remove() {}, scrollIntoView() {}, focus() {},
      classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      dispatchEvent(ev) { (this.listeners[ev.type] || []).forEach(fn => fn(ev)); },
      click() { this.dispatchEvent({ type: 'click', preventDefault() {}, target: this }); },
      querySelectorAll(sel) {
        const res = [];
        const match = (n) => sel.split(',').some(s => {
          s = s.trim();
          if (s.startsWith('.')) return String(n.className).split(/\s+/).includes(s.slice(1));
          if (s.startsWith('#')) return n.id === s.slice(1);
          return n.tagName === s.toUpperCase();
        });
        const walk = (n) => { for (const c of n.children || []) { if (match(c)) res.push(c); walk(c); } };
        walk(this);
        return res;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    };
    Object.defineProperty(el, 'innerHTML', { get: () => '', set(v) { if (v === '') el.children = []; } });
    Object.defineProperty(el, 'textContent', {
      get() { return el._text + el.children.map(c => c.textContent).join(' '); },
      set(v) { el._text = String(v ?? ''); el.children = []; }
    });
    Object.defineProperty(el, 'form', { get() { return el._form; }, set(v) { el._form = v; } });
    return el;
  }

  const mountTarget = makeEl('div');
  const fetches = [];
  const doc = {
    readyState: 'complete',
    body: makeEl('body'),
    documentElement: makeEl('html'),
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    getElementById: () => mountTarget,
    addEventListener() {}
  };
  const fetchMock = async (url, opts = {}) => {
    fetches.push({ url, opts });
    if (url.startsWith('/api/captacao/academias')) {
      if (url.includes('Vazia')) return { ok: true, status: 200, json: async () => [] };
      return { ok: true, status: 200, json: async () => [{ id: 'ac-pro-1', nome: 'Academia Pro Alfa', cidade: 'São Paulo', uf: 'SP' }] };
    }
    return { ok: true, status: 201, json: async () => ({ ok: true }) };
  };

  const win = { location: { href: 'http://localhost:3130/', search: '' }, matchMedia: () => ({ matches: true }), addEventListener() {} };
  const sandbox = { window: win, document: doc, navigator: { userAgent: 'Mozilla/5.0' }, URLSearchParams, fetch: fetchMock, setTimeout, clearTimeout, Promise, Date };
  win.window = win;
  vm.createContext(sandbox);
  vm.runInContext(alunoSrc, sandbox, { filename: 'lead-bot-aluno.js' });
  vm.runInContext(botSrc, sandbox, { filename: 'lead-bot.js' });

  const Bot = sandbox.window.FitGestyLeadBot;
  Bot.mount(mountTarget, { typingDelayMs: 0 });
  await new Promise(r => setImmediate(r));
  assert.match(mountTarget.textContent, /Como podemos ajudar\?/);
  const subtitle = () => mountTarget.querySelector('.chat-status-text').textContent.trim();
  assert.equal(subtitle(), 'Assistente automático');
  const findBtn = (t) => mountTarget.querySelectorAll('button').find(b => b.textContent.includes(t));
  assert.ok(findBtn('Tenho uma academia'));
  assert.ok(findBtn('Quero treinar em uma academia'));

  findBtn('Quero treinar em uma academia').click();
  await new Promise(r => setImmediate(r));
  assert.equal(subtitle(), 'Assistente automático · seus dados ficam registrados no funil da academia');
  assert.doesNotMatch(subtitle(), /1 dia útil/);

  const submitInp = (val) => {
    const form = mountTarget.querySelector('form');
    const inp = mountTarget.querySelector('input');
    inp.value = val;
    form.dispatchEvent({ type: 'submit', preventDefault() {} });
  };
  submitInp('Mariana Oliveira');
  await new Promise(r => setImmediate(r));
  submitInp('(00) 90000-0101');
  await new Promise(r => setImmediate(r));
  findBtn('Pular').click();
  await new Promise(r => setImmediate(r));

  // Busca sem resultado primeiro -> nada enviado para POST
  submitInp('CidadeVazia');
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.match(mountTarget.textContent, /Ainda não há academias parceiras do FitGesty em CidadeVazia/);
  assert.ok(findBtn('Tentar outra cidade'));
  assert.ok(findBtn('Encerrar'));
  assert.equal(fetches.filter(f => f.url === '/api/captacao/aluno').length, 0);

  findBtn('Tentar outra cidade').click();
  await new Promise(r => setImmediate(r));
  submitInp('São Paulo');
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));

  findBtn('Academia Pro Alfa — São Paulo/SP').click();
  await new Promise(r => setImmediate(r));
  findBtn('Pilates').click();
  findBtn('Continuar').click();
  await new Promise(r => setImmediate(r));
  findBtn('Tarde').click();
  await new Promise(r => setImmediate(r));
  findBtn('Pular').click();
  await new Promise(r => setImmediate(r));

  assert.match(mountTarget.textContent, /Seus dados serão enviados à academia escolhida e à equipe da plataforma FitGesty, que opera o serviço e pode consultá-los e excluí-los/);
  const chk = mountTarget.querySelector('input');
  chk.checked = true;
  chk.dispatchEvent({ type: 'change' });
  findBtn('Revisar').click();
  await new Promise(r => setImmediate(r));
  assert.ok(findBtn('Corrigir'));
  findBtn('Enviar').click();
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));

  const posts = fetches.filter(f => f.url === '/api/captacao/aluno');
  assert.equal(posts.length, 1);
  assert.match(mountTarget.textContent, /Pronto! Seus dados ficaram registrados no funil da Academia Pro Alfa\./);
  assert.doesNotMatch(mountTarget.textContent, /O que acontece depois/);

  // Nova instância -> cidade vazia -> Encerrar -> novo CTA reinicia sem ficar preso
  Bot.mount(mountTarget, { typingDelayMs: 0 });
  await new Promise(r => setImmediate(r));
  Bot.open({ contexto: 'aluno', typingDelayMs: 0 });
  await new Promise(r => setImmediate(r));
  submitInp('Lucas Pereira');
  await new Promise(r => setImmediate(r));
  submitInp('00900001234');
  await new Promise(r => setImmediate(r));
  findBtn('Pular').click();
  await new Promise(r => setImmediate(r));
  submitInp('CidadeVazia');
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  findBtn('Encerrar').click();
  assert.match(mountTarget.textContent, /Atendimento encerrado/);
  assert.equal(subtitle(), 'Assistente automático');
  Bot.open({ typingDelayMs: 0 });
  await new Promise(r => setImmediate(r));
  assert.match(mountTarget.textContent, /Como podemos ajudar\?/);
  assert.equal(subtitle(), 'Assistente automático');
  findBtn('Tenho uma academia').click();
  await new Promise(r => setImmediate(r));
  assert.equal(subtitle(), 'Assistente automático · seus dados ficam registrados no nosso funil');
  Bot.open({ contexto: 'aluno', typingDelayMs: 0 });
  await new Promise(r => setImmediate(r));
  assert.equal(subtitle(), 'Assistente automático · seus dados ficam registrados no funil da academia');
  assert.ok(mountTarget.querySelector('#fg-aluno-input-0'), 'deve reiniciar roteiro do aluno após Encerrar');
});

test('produção supabase: UUID inválido (22P02) vira null/[] sem 500 e busca restringe select=', () => {
  const { execFileSync } = require('node:child_process');
  const script = `
    const assert = require('node:assert/strict');
    const calls = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('select=id,name,cidade,uf')) {
        return { ok: true, status: 200, text: async () => JSON.stringify([]) };
      }
      return {
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ code: '22P02', message: 'invalid input syntax for type uuid: "nao-existe"' })
      };
    };
    const dbProd = require('./backend/db');
    (async () => {
      assert.equal(await dbProd.getAcademyById('nao-existe'), null);
      assert.equal(await dbProd.updateAcademy('nao-existe', { cidade: 'SP' }), null);
      assert.equal(await dbProd.updateStudentLeadStatus('nao-existe', 'nao-existe', 'novo'), null);
      assert.deepEqual(await dbProd.getStudentLeadsByAcademy('nao-existe'), []);
      assert.equal(await dbProd.deleteAcademy('nao-existe'), null); // id inválido: nada apagado (rota responde 404)
      assert.deepEqual(await dbProd.searchActiveProAcademiesByCity('Campo Grande'), []);
      assert.ok(calls.some(u => u.includes('select=id,name,cidade,uf')));
    })().catch((e) => { console.error(e); process.exit(1); });
  `;
  execFileSync(process.execPath, ['-e', script], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, FITGESTY_LOCAL_DB: '0', SUPABASE_URL: 'https://stub.supabase.co', SUPABASE_KEY: 'stub-key' }
  });
});

test('frontend: painel admin Alunos interessados oculta no Starter e renderiza seguro no Pro', async () => {
  const adminLeadsSrc = fs.readFileSync(path.join(__dirname, '../frontend/public/admin-leads.js'), 'utf8');
  assert.doesNotMatch(adminLeadsSrc, /pipeline|1490|💬/);

  function node(tag = 'div') {
    const n = {
      tagName: String(tag).toUpperCase(),
      children: [], _text: '', className: '', hidden: false, value: '', colSpan: 1, dataset: {}, listeners: {},
      setAttribute() {},
      appendChild(c) { this.children.push(c); return c; },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      dispatchEvent(ev) { (this.listeners[ev.type] || []).forEach(fn => fn(ev)); }
    };
    Object.defineProperty(n, 'innerHTML', { get: () => '', set(v) { if (v === '') n.children = []; } });
    Object.defineProperty(n, 'textContent', {
      get() { return n._text + n.children.map(c => c.textContent).join(' '); },
      set(v) { n._text = String(v ?? ''); n.children = []; }
    });
    return n;
  }

  const dom = {
    captacaoPlanoAviso: node('div'),
    captacaoConteudo: node('div'),
    tableLeads: node('tbody'),
    navBadgeLeads: node('span'),
    kpiLeadsTotal: node('div'),
    kpiLeadsNovos: node('div'),
    buscaLeadInput: node('input')
  };
  let mockResp = { disponivel: false, plano: 'Starter' };
  const putCalls = [];
  const doc = {
    readyState: 'complete',
    createElement: (t) => node(t),
    getElementById: (id) => dom[id] || null,
    addEventListener() {}
  };
  const win = {
    FG: {
      apiFetch: async (url, opts = {}) => {
        if (opts.method === 'PUT') {
          putCalls.push({ url, body: JSON.parse(opts.body) });
          return { ok: true, status: 200, json: async () => ({ status: 'em_contato' }) };
        }
        return { ok: true, status: 200, json: async () => mockResp };
      }
    }
  };
  const sb = { window: win, document: doc, FG: win.FG, stateLeads: [], showToast() {}, Promise, Date };
  win.window = win;
  vm.createContext(sb);
  vm.runInContext(adminLeadsSrc, sb, { filename: 'admin-leads.js' });

  await sb.window.FGAdminCaptacao.load();
  assert.equal(dom.captacaoConteudo.hidden, true);
  assert.equal(dom.captacaoPlanoAviso.hidden, false);
  assert.equal(
    dom.captacaoPlanoAviso.textContent,
    'O funil de alunos interessados faz parte do plano Pro. Com ele, sua academia aparece para quem procura academia na sua cidade pelo site da FitGesty, e os interessados chegam direto aqui. Para mudar de plano, fale com a equipe FitGesty.'
  );
  assert.equal(dom.navBadgeLeads.textContent, 'Pro');

  mockResp = {
    disponivel: true,
    leads: [{
      id: 'la-1',
      nome: 'Aluno <script>alert(2)</script>',
      whatsapp: '00900000101',
      email: 'aluno@exemplo.com',
      modalidades: ['Pilates', 'Bike Indoor'],
      periodo_contato: 'Manhã',
      observacao: 'Obs <img src=x>',
      status: 'novo',
      criado_em: '2026-11-29T10:00:00.000Z'
    }]
  };
  await sb.window.FGAdminCaptacao.load();
  assert.equal(dom.captacaoConteudo.hidden, false);
  assert.equal(dom.captacaoPlanoAviso.hidden, true);
  assert.equal(dom.kpiLeadsTotal.textContent, '1');
  assert.equal(dom.kpiLeadsNovos.textContent, '1');
  assert.match(dom.tableLeads.textContent, /Aluno <script>alert\(2\)<\/script>/);

  const findTag = (root, tag) => {
    let out = root.tagName === tag ? [root] : [];
    for (const c of root.children || []) out = out.concat(findTag(c, tag));
    return out;
  };
  const links = findTag(dom.tableLeads, 'A');
  assert.equal(links[0].href, 'https://wa.me/5500900000101');
  assert.doesNotMatch(links[0].textContent, /💬/);

  const selects = findTag(dom.tableLeads, 'SELECT');
  selects[0].value = 'em_contato';
  selects[0].dispatchEvent({ type: 'change' });
  await new Promise(r => setImmediate(r));
  assert.equal(putCalls.length, 1);
  assert.equal(putCalls[0].url, '/api/captacao/alunos/la-1');
  assert.equal(putCalls[0].body.status, 'em_contato');

  // Telefone fora de 10-11 dígitos não vira link wa.me quebrado
  mockResp = {
    disponivel: true,
    leads: [{ id: 'la-2', nome: 'Curto', whatsapp: '123', modalidades: ['Yoga'], periodo_contato: 'Noite', status: 'novo' }]
  };
  await sb.window.FGAdminCaptacao.load();
  assert.equal(findTag(dom.tableLeads, 'A').length, 0);

  // admin-painel.js deve iniciar mesmo quando readyState === 'complete' (DOMContentLoaded já passou)
  const painelSrc = fs.readFileSync(path.join(__dirname, '../frontend/public/admin-painel.js'), 'utf8');
  const reqCalls = [];
  let captacaoReloads = 0;
  const painelSb = {
    window: { addEventListener() {} },
    document: { readyState: 'complete', getElementById: () => null, addEventListener() {}, body: { classList: { contains: () => false, toggle() {} } }, documentElement: { classList: { toggle() {} } } },
    localStorage: { getItem: () => null },
    FG: { session: { get: () => 'Acad Teste' } },
    setTxt() {}, renderPlanos() {}, renderTabelaAlunos() {}, renderTabelaVencimentos() {},
    renderEquipamentos() {}, renderReservas() {}, renderFinanceiro() {}, renderTabelaDespesas() {},
    renderCatraca() {}, renderAvisos() {},
    reqAdmin: async (u) => { reqCalls.push(u); return []; },
    Promise, Date, console, setTimeout
  };
  painelSb.window.FGAdminCaptacao = { load: async () => { captacaoReloads++; }, render() {} };
  vm.createContext(painelSb);
  vm.runInContext(painelSrc, painelSb, { filename: 'admin-painel.js' });
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.ok(reqCalls.includes('/api/members'), 'carregarTudo deve rodar quando DOMContentLoaded já ocorreu');
  assert.equal(captacaoReloads, 1, 'carregarTudo deve atualizar FGAdminCaptacao.load()');
});
