/*
  Testes TDD da Onda 11 (Parte 2 — item 8): remoção de "reservas" das páginas públicas,
  chat do consultor e validação de leads.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-sem-reservas-teste-com-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-sr@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-sr-12345';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-sr-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');

const PUBLIC = path.join(__dirname, '..', 'frontend', 'public');

let ipSeq = 1;
const novoIp = () => `10.80.0.${++ipSeq}`;

function postLead(body, ip = novoIp()) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = Readable.from([Buffer.from(payload)]);
    req.method = 'POST';
    req.url = '/api/leads/capturar';
    req.socket = { remoteAddress: ip };
    req.headers = { host: 'localhost:3000', 'content-type': 'application/json' };
    const res = {
      req,
      headersSent: false,
      _headers: {},
      setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
      getHeader(k) { return this._headers[k.toLowerCase()]; },
      writeHead(status, h = {}) {
        this.status = status;
        for (const [k, v] of Object.entries(h)) this._headers[k.toLowerCase()] = v;
        this.headersSent = true;
      },
      end(data) {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch { /* texto */ }
        resolve({ status: this.status, headers: this._headers, body: parsed });
      }
    };
    server.emit('request', req, res);
    setTimeout(() => reject(new Error('timeout POST /api/leads/capturar')), 5000).unref();
  });
}

function leadBase(objetivo) {
  return {
    nome: 'Carlos Silva',
    whatsapp: '67999990000',
    email: 'carlos@academia.com',
    situacao_negocio: 'Já está em funcionamento',
    tamanho_alunos: 'Até 200 alunos',
    modalidades: ['Musculação'],
    objetivo,
    consentimento_lgpd: true
  };
}

before(async () => {
  await db.initDb();
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  resetRateLimits();
});

test('estático: nenhuma ocorrência de "reserv" nas páginas públicas e textos da LP', () => {
  const arquivosPublicos = [
    'index.html',
    'landing.js',
    'lead-bot.js',
    'lead-bot-aluno.js',
    'login.html',
    'login-page.js'
  ];
  for (const arquivo of arquivosPublicos) {
    const conteudo = fs.readFileSync(path.join(PUBLIC, arquivo), 'utf8');
    assert.doesNotMatch(conteudo, /reserv/i, `${arquivo} ainda menciona "reserv"`);
  }
});

test('API: POST /api/leads/capturar aceita objetivo novo (201) e recusa objetivo antigo (400)', async () => {
  const ok = await postLead(leadBase('Controle de acesso (catraca)'));
  assert.equal(ok.status, 201);
  assert.equal(ok.body.ok, true);
  assert.ok(ok.body.leadId);

  const antigo = await postLead(leadBase('Controle de catraca & reservas'));
  assert.equal(antigo.status, 400);
  assert.ok(antigo.body.error);
});
