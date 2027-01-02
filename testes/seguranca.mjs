/* Testes de segurança: tenta invadir uma cópia local do servidor. Nunca rode contra o endereço real.
   Precisa de um MySQL/MariaDB local. O banco "raiox_teste_seg" é APAGADO e recriado a cada vez.
   DB_HOST=127.0.0.1 DB_USER=raiox DB_SENHA=... npm run test:seguranca */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, statSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORTA = 3299, SITE = `http://127.0.0.1:${PORTA}`, BANCO = 'raiox_teste_seg';
const { DB_HOST = '127.0.0.1', DB_PORT = '3306', DB_USER = 'raiox', DB_SENHA = '' } = process.env;
const db = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_SENHA, multipleStatements: true, dateStrings: true });
await db.query(`DROP DATABASE IF EXISTS ${BANCO}; CREATE DATABASE ${BANCO} CHARACTER SET utf8mb4; USE ${BANCO}`);
const um = async (s, p) => (await db.query(s, p))[0][0];

const pasta = path.join(mkdtempSync(path.join(tmpdir(), 'raiox-seg-')), 'arquivos');
let site, saida = '';
async function ligar(extra = {}) {
  site = spawn(process.execPath, ['servidor/index.mjs'], { cwd: raiz, env: { PATH: process.env.PATH, PORT: String(PORTA), SITE_URL: 'https://raio-xpredial.com.br', SEGREDO_SITE: 'x'.repeat(40),
    DB_HOST, DB_PORT, DB_USER, DB_SENHA, DB_NAME: BANCO, PASTA_ARQUIVOS: pasta, ADMIN_EMAIL: 'dona@exemplo.com', ADMIN_SENHA: 'Varanda90417', ...extra } });
  let log = '';
  for (const s of [site.stdout, site.stderr]) s.on('data', d => { log += d; saida += d; });
  for (let i = 0; i < 100 && !log.includes('no ar na porta'); i++) { assert.equal(site.exitCode, null, log); await new Promise(r => setTimeout(r, 100)); }
}
const desligar = () => new Promise(r => { site.on('exit', r); site.kill('SIGTERM'); });

let ipN = 1;
class Pessoa {
  constructor() { this.ip = `203.0.113.${ipN++}`; }
  async pedir(m, u, b, cab = {}) {
    const r = await fetch(SITE + u, { method: m, headers: { 'X-Forwarded-For': this.ip, ...(b ? { 'Content-Type': 'application/json' } : {}), ...(this.c ? { Cookie: this.c } : {}), ...cab }, body: b ? (typeof b === 'string' ? b : JSON.stringify(b)) : undefined, redirect: 'manual' });
    const c = r.headers.get('set-cookie'); if (c) { this.c = c.split(';')[0]; this.biscoito = c; }
    const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch { /* não é JSON */ }
    return Array.isArray(j) ? Object.assign(j, { st: r.status }) : { ...j, st: r.status, cab: r.headers, texto: t };
  }
  get(u, cab) { return this.pedir('GET', u, undefined, cab); }
  post(u, b = {}, cab) { return this.pedir('POST', u, b, cab); }
}
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function numero(chave, mais = 0) {
  const bits = [...chave].map(c => B32.indexOf(c).toString(2).padStart(5, '0')).join(''), k = Buffer.from(bits.match(/.{8}/g).map(x => parseInt(x, 2)));
  const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + mais));
  const h = createHmac('sha1', k).update(m).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

let ok = 0, ruins = 0;
async function teste(nome, fn) { try { await fn(); ok++; console.log('✓', nome); } catch (e) { ruins++; console.log('✗', nome, '\n ', e.stack.split('\n').slice(0, 6).join('\n  ')); } }

await ligar();
const dona = new Pessoa(), entrarDona = (p, extra = {}) => p.post('/api/entrar', { perfil: 'admin', email: 'dona@exemplo.com', senha: 'Varanda90417', ...extra });
assert.equal((await entrarDona(dona)).st, 200);
const XSS = '"><img src=x onerror=alert(1)>';
/* dois clientes separados, cada um com prédio, síndico e zelador */
async function cliente(n) {
  const c = (await dona.post('/api/admin/clientes', { tipo: 'Administradora', nome: 'Administradora ' + n, resp: 'R', email: `adm${n}@exemplo.com`, senha: 'Corredor5582' + n })).id;
  await db.query("INSERT INTO pedidos (referencia, cliente_id, usuario_id, chave, codigo, itens, valor, forma, doc_resumo, situacao, acesso, criado_em) SELECT ?, ?, id, ?, ?, '[{\"produto\":\"torre-100\",\"quantidade\":1}]', 99.9, 'PIX', '', 'ativa', 1, NOW() FROM usuarios LIMIT 1", ['RXP-' + n, c, 'k' + n, 'c' + n]);
  await db.query('UPDATE pedidos SET codigo = NULL WHERE cliente_id = ?', [c]);
  const base = { nome: 'Prédio ' + n, sistemas: [{ id: 's1', cat: 'elev', nome: 'Elevadores', qtd: 2, local: '' }], plano: [{ id: 'p1', sis: 's1', ativ: 'Verificar', freq: 7, resp: 'Zelador', ultima: '2026-12-01' }],
    os: [{ id: 'o1', num: 'OS-0001', titulo: 'Bomba', resp: 'Hidro Ltda', custo: 4321, status: 'Aberta' }, { id: 'o2', num: 'OS-0002', titulo: 'Lâmpada', resp: 'Zelador', custo: 10, status: 'Aberta' }],
    forn: [{ id: 'f1', nome: 'Hidro Ltda', tel: '11 91234-5678' }], docs: [{ id: 'd1', tipo: 'AVCB', cat: 'incendio', validade: '2027-01-01' }], reformas: [{ id: 'r1', unid: '101', resp: 'Eng. Fulano' }], check: ['Bombas'], seq: 3 };
  await db.query('UPDATE pedidos SET situacao = ? WHERE cliente_id = ?', ['cancelada', c]);
  const p = await dona.post('/api/predios', { cliente: c, predio: base, torres: [{ id: 't1', nome: 'A', unid: 90, pav: 10 }] });
  assert.equal(p.st, 200, p.erro);
  const ps = await dona.post(`/api/predios/${p.id}/pessoas`, { nome: 'Síndico ' + n, papel: 'sindico', senha: 'Jardineira31' });
  const pz = await dona.post(`/api/predios/${p.id}/pessoas`, { nome: 'Zé ' + n, papel: 'zelador', senha: 'Escada7731' });
  const sid = ps.find(x => x.papel === 'sindico').id, zid = pz.find(x => x.papel === 'zelador').id;
  const s = new Pessoa(), z = new Pessoa(), a = new Pessoa();
  assert.equal((await s.post('/api/entrar', { perfil: 'sindico', codigo: p.codigo, pessoa: sid, senha: 'Jardineira31' })).st, 200);
  assert.equal((await z.post('/api/entrar', { perfil: 'zelador', codigo: p.codigo, pessoa: zid, senha: 'Escada7731' })).st, 200);
  assert.equal((await a.post('/api/entrar', { perfil: 'adm', email: `adm${n}@exemplo.com`, senha: 'Corredor5582' + n })).st, 200);
  return { c, p: p.id, codigo: p.codigo, s, z, a, sid, zid };
}
const A = await cliente(1), B = await cliente(2);

await teste('sem entrar na conta, nenhuma rota privada responde', async () => {
  const x = new Pessoa();
  for (const u of ['/api/versoes', '/api/assinatura', '/api/meus-predios', '/api/predios/' + A.p, '/api/admin/resumo', '/api/admin/vendas', '/api/admin/ligacao', '/api/admin/seguranca']) assert.equal((await x.get(u)).st, 401, u);
  for (const u of ['/api/minha-senha', '/api/predios', `/api/predios/${A.p}/alteracoes`, `/api/predios/${A.p}/pessoas`, `/api/pessoas/${A.sid}/senha`, '/api/arquivos', '/api/admin/clientes', '/api/admin/produtos', '/api/minha-verificacao/preparar']) assert.equal((await x.post(u)).st, 401, u);
  assert.equal((await x.get('/api/estado')).sess, null);
});
await teste('um cliente não vê nem altera nada do outro', async () => {
  for (const q of [A.s, A.z, A.a]) {
    assert.equal((await q.get('/api/predios/' + B.p)).st, 404); assert.equal((await q.get(`/api/predios/${B.p}?copia=1`)).st, 404);
    assert.equal((await q.post(`/api/predios/${B.p}/alteracoes`, { valores: { nome: 'X' } })).st, 404);
    assert.notEqual((await q.post(`/api/predios/${B.p}/pessoas`, { nome: 'x', papel: 'sindico', senha: 'Portao5521' })).st, 200);
    assert.notEqual((await q.post(`/api/pessoas/${B.sid}/senha`, { senha: 'Portao5521' })).st, 200);
    assert.notEqual((await q.post(`/api/pessoas/${B.zid}/remover`)).st, 200);
    assert.equal((await q.post('/api/arquivos', { predio: B.p, dados: 'data:image/png;base64,AAAA' })).st, 404);
    assert.equal((await q.post('/api/registro', { predio: B.p, acao: 'x' })).st, 404);
    const e = await q.get('/api/estado'); assert.ok(!e.texto.includes('Prédio 2') && !e.texto.includes('Administradora 2')); assert.equal(e.log.length, 0);
    for (const u of ['/api/admin/resumo', '/api/admin/vendas', '/api/admin/seguranca']) assert.equal((await q.get(u)).st, 403);
    for (const u of ['/api/admin/clientes', `/api/admin/clientes/${B.c}`, `/api/admin/clientes/${A.c}/remover`, `/api/predios/${A.p}/liberar`, `/api/predios/${A.p}/remover`]) assert.equal((await q.post(u)).st, 403, u);
  }
});
await teste('zelador não recebe custos de terceiros, fornecedores, documentos, reformas, valores nem e-mails', async () => {
  for (const r of [await A.z.get('/api/estado'), await A.z.get('/api/predios/' + A.p)]) for (const t of ['4321', '91234', 'AVCB', 'Fulano', 'adm1@', '99.9', 'Síndico 1']) assert.ok(!r.texto.includes(t), t);
  assert.ok(!(await A.s.get('/api/estado')).texto.includes('99.9'));
  assert.equal((await A.z.post(`/api/predios/${A.p}/pessoas`, { nome: 'x', papel: 'sindico', senha: 'Portao5521' })).st, 403);
});
await teste('zelador conclui a OS sem apagar nem mudar o que é da administração', async () => {
  const m = { listas: { os: { ups: [{ id: 'o2', titulo: 'MUDOU', status: 'Concluída', concl: '2026-12-20', rel: { feito: 'ok' } }, { id: 'o1', status: 'Em andamento' }], del: ['o1'] }, docs: { ups: [], del: ['d1'] }, plano: { ups: [{ id: 'p1', ativ: 'MUDOU', ultima: '2026-12-20' }], del: ['p1'] } }, valores: { nome: 'MUDOU', pub: { on: true, tk: 'a'.repeat(20) } }, mapas: { isph: { x: 1 } } };
  assert.equal((await A.z.post(`/api/predios/${A.p}/alteracoes`, m)).st, 200);
  const d = await A.s.get('/api/predios/' + A.p);
  assert.ok(!d.texto.includes('MUDOU')); assert.equal(d.os.find(o => o.id === 'o1').custo, 4321); assert.equal(d.os.find(o => o.id === 'o2').status, 'Concluída');
  assert.equal(d.plano[0].ultima, '2026-12-20'); assert.equal(d.docs.length, 1); assert.equal(d.pub, undefined); assert.equal(d.isph?.x, undefined);
});
await teste('programa no lugar de data, número, código ou foto é jogado fora', async () => {
  assert.equal((await A.z.post(`/api/predios/${A.p}/alteracoes`, { listas: { plano: { ups: [{ id: 'p1', ultima: '2026-01-01' + XSS }] }, rondas: { ups: [{ id: 'rd1', data: XSS, hora: XSS, res: [{ it: 'x', ok: false, fotos: [XSS, 'https://mau.exemplo/x.png', 'data:text/html,x'] }] }] } } })).st, 200);
  assert.equal((await A.s.post(`/api/predios/${A.p}/alteracoes`, { listas: { plano: { ups: [{ id: 'p9', sis: XSS, ativ: 'a', freq: XSS }] }, docs: { ups: [{ id: 'd9', tipo: 'x', emissao: XSS, validade: XSS, anexos: [XSS] }] } }, mapas: { vi: { s1: { data: XSS, [XSS]: 1 } } } })).st, 200);
  assert.ok(!(await A.s.get('/api/predios/' + A.p)).texto.includes('onerror'));
});
await teste('a página só aceita os próprios scripts (CSP por impressão digital) e traz os cabeçalhos de proteção', async () => {
  const r = await new Pessoa().get('/'), csp = r.cab.get('content-security-policy'), scripts = csp.split(';').find(x => x.trim().startsWith('script-src '));
  assert.ok(!scripts.includes('unsafe') && csp.includes("frame-ancestors 'none'") && csp.includes("script-src-attr 'none'"));
  const dentro = [...r.texto.matchAll(/<script>([\s\S]*?)<\/script>/g)]; assert.ok(dentro.length >= 2);
  for (const m of dentro) assert.ok(scripts.includes(createHash('sha256').update(m[1]).digest('base64')));
  for (const h of ['strict-transport-security', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy', 'cross-origin-opener-policy']) assert.ok(r.cab.get(h), h);
  assert.ok(/__Host-rx=.*HttpOnly.*SameSite=Lax.*Secure/.test(dona.biscoito));
});
await teste('a página sai sem os comentários do código, com aviso de direitos, e os copiadores de site são recusados', async () => {
  const x = new Pessoa(), r = await x.get('/'), codigo = [...r.texto.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('');
  assert.ok(!saida.includes('sem enxugar'), saida); assert.ok(codigo.length > 3e5 && !codigo.includes('/* estado e gravação') && !codigo.includes('const cobAb=')); assert.match(r.texto, /Cópia e reprodução proibidas/);
  assert.match(codigo, /location\.replace\("https:\/\/"\+/);
  for (const ua of ['Mozilla/4.5 (compatible; HTTrack 3.0x; Windows 98)', 'Wget/1.21', 'Scrapy/2.11', 'GPTBot/1.2']) assert.equal((await x.get('/', { 'User-Agent': ua })).st, 403, ua);
  for (const ua of ['Mozilla/5.0 (compatible; Googlebot/2.1)', 'WhatsApp/2.23', 'facebookexternalhit/1.1', 'Mozilla/5.0 (iPhone)']) assert.equal((await x.get('/', { 'User-Agent': ua })).st, 200, ua);
  assert.match((await x.get('/robots.txt')).texto, /Disallow: \/api\//); assert.match((await x.get('/api/estado')).cab.get('x-robots-tag'), /noindex/);
});
await teste('código do servidor, configuração e segredos não são entregues pelo site', async () => {
  const x = new Pessoa();
  for (const u of ['/servidor/index.mjs', '/servidor/config.mjs', '/package.json', '/.env', '/.git/config', '/testes/seguranca.mjs', '/README.md', '/img/%2e%2e/package.json', '/img/..%2fpackage.json', '/vendor/%2e%2e%2f%2e%2e%2fetc/passwd', '/api/arquivos/..%2f.segredo', '//', '/api/logo/.segredo']) {
    const r = await x.get(u); assert.ok(r.st >= 400 && r.st < 500, u + ' ' + r.st); }
  /* fetch arruma o caminho antes de mandar; aqui vai cru */
  const cru = p => new Promise((s, n) => http.get({ host: '127.0.0.1', port: PORTA, path: p }, r => { r.resume(); s(r.statusCode); }).on('error', n));
  { const r = await fetch(SITE + '/img/anima-1-levantamento.svg'); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /^image\/svg/); assert.match(r.headers.get('content-security-policy'), /script-src-attr 'none'/); }
  for (const p of ['/img/../package.json', '/vendor/../servidor/config.mjs', '/../../etc/passwd', '//etc/passwd', '/img/..\\package.json']) assert.ok([400, 404].includes(await cru(p)), p);
});
await teste('pedido vindo de outro site é recusado', async () => {
  for (const cab of [{ Origin: 'https://mau.exemplo' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Content-Type': 'text/plain' }]) assert.equal((await dona.post('/api/registro', { acao: 'x' }, cab)).st, 403, JSON.stringify(cab));
});
await teste('comandos de banco nos campos não têm efeito e nada derruba o servidor', async () => {
  const x = new Pessoa(), sql = "' OR 1=1 -- ";
  for (const b of [{ perfil: 'admin', email: sql, senha: sql }, { perfil: { a: 1 }, email: { email: 1 }, senha: { a: 1 } }, { perfil: 'admin', email: ['dona@exemplo.com'], senha: null }, { perfil: 'zelador', codigo: { codigo: 1 }, pessoa: { id: 1 }, senha: 'x' }]) assert.equal((await x.post('/api/entrar', b)).st, 401);
  assert.equal((await x.post('/api/entrada/predio', { codigo: { codigo: 1 } })).st, 404); assert.equal((await x.post('/api/entrada/predio', { codigo: '%' })).st, 404);
  assert.equal((await x.get('/api/condomino/' + encodeURIComponent(sql))).st, 404);
  const lixo = [null, 1, 'x', [], {}, [null], { listas: null }, { listas: { os: { ups: [null, 1, {}], del: 5 } } }, { mapas: { vi: [] }, valores: [] }, { valores: { pub: { on: true, tk: ['a'.repeat(20)] }, nome: { a: 1 }, seq: 'x' } }, { novos: 'x', listas: { os: { ups: 'abc' } } }];
  for (const l of lixo) { const r = await B.s.post(`/api/predios/${B.p}/alteracoes`, JSON.stringify(l)); assert.ok(r.st < 500, JSON.stringify(l) + r.st); }
  for (const u of [`/api/predios/${B.p}/torres`, '/api/predios', '/api/arquivos', '/api/registro', `/api/predios/${B.p}/pessoas`]) for (const l of [{}, { torres: [null], predio: 1, dados: {}, acao: {}, papel: '__proto__', nome: {}, senha: {} }, { torres: 'x', predio: { a: 1 }, papel: ['sindico'] }]) { const r = await B.a.post(u, l); assert.ok(r.st < 500, u + r.st); }
  let fundo = '1'; for (let i = 0; i < 5000; i++) fundo = `[${fundo}]`;
  assert.ok((await B.s.post(`/api/predios/${B.p}/alteracoes`, `{"valores":{"extra":${fundo}}}`)).st < 500);
  await B.s.post(`/api/predios/${B.p}/alteracoes`, '{"mapas":{"vi":{"__proto__":{"perfil":"admin"}}},"valores":{"__proto__":{"perfil":"admin"}}}');
  assert.equal((await B.s.get('/api/admin/seguranca')).st, 403); assert.equal((await dona.get('/api/estado')).st, 200);
});
await teste('zelador entra pelo e-mail ou pelo código do prédio; o e-mail não aparece na tela de entrada', async () => {
  const e = 'ze1@exemplo.com', entrar = b => new Pessoa().post('/api/entrar', { perfil: 'zelador', senha: 'Escada7731', ...b });
  assert.equal((await entrar({ email: e })).st, 401);
  for (const q of [A.z, B.s, B.a]) assert.ok([403, 404].includes((await q.post(`/api/pessoas/${A.zid}/email`, { email: 'mau@exemplo.com' })).st));
  assert.equal((await A.s.post(`/api/pessoas/${A.zid}/email`, { email: 'nada' })).st, 400); assert.equal((await A.s.post(`/api/pessoas/${A.sid}/email`, { email: 'x@exemplo.com' })).st, 400);
  assert.equal((await A.s.post(`/api/pessoas/${A.zid}/email`, { email: 'dona@exemplo.com' })).st, 409);
  const l = await A.s.post(`/api/pessoas/${A.zid}/email`, { email: 'Ze1@Exemplo.com ' }); assert.equal(l.st, 200, l.erro); assert.equal(l.find(x => x.id === A.zid).email, e);
  assert.equal((await entrar({ email: e })).st, 200); assert.equal((await entrar({ codigo: A.codigo, pessoa: A.zid })).st, 200);
  assert.equal((await entrar({ email: e, senha: 'Errada7731' })).st, 401); assert.equal((await entrar({ email: e, perfil: 'sindico' })).st, 401);
  assert.ok(!(await new Pessoa().post('/api/entrada/predio', { codigo: A.codigo })).texto.includes('@')); assert.ok(!(await A.z.get('/api/estado')).texto.includes('ze1@'));
  assert.equal((await A.s.post(`/api/predios/${A.p}/pessoas`, { nome: 'Outro', papel: 'zelador', senha: 'Escada7731', email: e })).st, 409);
  assert.equal((await A.s.post(`/api/predios/${A.p}/pessoas`, { nome: 'Outro', papel: 'sindico', senha: 'Escada7731', email: 's@exemplo.com' })).st, 400);
  assert.equal((await A.s.post(`/api/pessoas/${A.zid}/email`, { email: '' })).st, 200); assert.equal((await entrar({ email: e })).st, 401); assert.equal((await entrar({ codigo: A.codigo, pessoa: A.zid })).st, 200);
});
await teste('página do morador: última manutenção e quem fez, sem senha e sem dado a mais', async () => {
  const x = new Pessoa(), tk = 'morador0morador0b', alt = (q, m) => q.s.post(`/api/predios/${B.p}/alteracoes`, m), pub = { tk, isp: true, reg: true, mes: false, docs: true };
  assert.equal((await alt(B, { listas: { os: { ups: [
    { id: 'm1', num: 'OS-9', titulo: 'Vazamento no apto 1502', sis: 's1', tipo: 'Corretiva', status: 'Concluída', concl: '2026-12-20', resp: 'Hidro Ltda', custo: 999, notas: 'segredo interno', rel: { tec: 'Hidro Ltda', prof: 'Fulano', fotos: [] } },
    { id: 'm2', num: 'OS-8', titulo: 'Limpeza do poço', sis: 's1', tipo: 'Preventiva', status: 'Concluída', concl: '2026-12-10', resp: 'Zelador', rel: { tec: 'José da Silva' } }] } }, valores: { pub: { ...pub, on: false } } })).st, 200);
  assert.equal((await x.get('/api/condomino/' + tk)).st, 404); assert.equal((await x.post(`/api/condomino/${tk}/reclamacao`, { desc: 'Porta com defeito', sis: 's1' })).st, 404);
  await alt(B, { valores: { pub: { ...pub, on: true } } });
  const r = await x.get('/api/condomino/' + tk);
  assert.deepEqual(r.hist.slice(0, 2).map(h => [h.d, h.s, h.q]), [['2026-12-20', 'Vazamento no apto', 'Hidro Ltda'], ['2026-12-10', 'Limpeza do poço', 'Equipe do prédio (zelador)']]);
  for (const s of ['1502', 'José', 'Fulano', 'segredo', '999', 'custo', 'chamados', '91234']) assert.ok(!r.texto.includes(s), s);
  await alt(B, { valores: { pub: { ...pub, on: true, ult: false, rec: false } } });
  const f = await x.get('/api/condomino/' + tk); assert.deepEqual(f.hist, []); assert.ok(!f.texto.includes('Hidro'));
  assert.equal((await x.post(`/api/condomino/${tk}/reclamacao`, { desc: 'Porta com defeito', sis: 's1' })).st, 403);
  await alt(B, { valores: { pub: { ...pub, on: true, ult: true, rec: true } } });
});
await teste('reclamação do morador: chega só à administração e não deixa passar lixo', async () => {
  const tk = 'morador0morador0b', u = `/api/condomino/${tk}/reclamacao`, x = new Pessoa(), foto = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
  const r = await x.post(u, { tipo: 'Risco de acidente', desc: 'Porta prendendo ' + XSS, sis: 's1', nome: 'Carla Moradora', unidade: 'Apto 77', contato: '11 98888-7777', fotos: [foto], status: 'Encerrado', prio: 'Baixa', autor: 'Síndico' });
  assert.equal(r.st, 200, r.erro); assert.match(r.protocolo, /^[A-Z2-9]{6}$/);
  const c = (await B.s.get('/api/estado')).predios[0].chamados.find(y => y.prot === r.protocolo);
  assert.equal(c.status, 'Novo'); assert.equal(c.prio, 'Alta'); assert.equal(c.autor, 'Morador · Apto 77 · Carla Moradora'); assert.equal(c.contato, '11 98888-7777'); assert.equal(c.titulo, 'Risco de acidente: Elevadores');
  assert.equal((await fetch(SITE + '/' + c.fotos[0])).status, 401); assert.equal((await fetch(SITE + '/' + c.fotos[0], { headers: { Cookie: B.s.c } })).status, 200);
  const z = await B.z.get('/api/estado'); for (const s of ['Carla', '98888', 'Porta prendendo', r.protocolo]) assert.ok(!z.texto.includes(s), s);
  assert.ok(!(await A.s.get('/api/estado')).texto.includes('Carla')); assert.ok(!(await x.get('/api/condomino/' + tk)).texto.includes('Carla'));
  /* virou serviço: o zelador vê o problema, sem saber quem reclamou */
  await B.s.post(`/api/predios/${B.p}/alteracoes`, { listas: { chamados: { ups: [{ ...c, status: 'Convertido em OS', os: 'o2' }] } } });
  const z2 = await B.z.get('/api/estado'); assert.ok(z2.texto.includes('Porta prendendo')); for (const s of ['Carla', '98888', 'Apto 77']) assert.ok(!z2.texto.includes(s), s);
  for (const b of [{}, { desc: 'x' }, { desc: 'sem lugar nenhum' }, { desc: { a: 1 }, sis: ['s1'], fotos: 'x', local: [1] }, { desc: 'foto falsa', sis: 's1', fotos: ['data:text/html;base64,AAAA'] }, { desc: 'foto falsa', sis: 's1', fotos: ['data:image/jpeg;base64,PHNjcmlwdD4='] }]) { const y = new Pessoa(), q = await y.post(u, b); assert.ok(q.st >= 400 && q.st < 500, JSON.stringify(b) + q.st); }
  assert.equal((await new Pessoa().post(u, { desc: 'de outro site', sis: 's1' }, { Origin: 'https://mau.exemplo' })).st, 403);
  const y = new Pessoa(); let st = 0; for (let i = 0; i < 11; i++) st = (await y.post(u, { desc: 'repetida demais', sis: 's1' })).st; assert.equal(st, 429);
  const tot = JSON.parse((await um('SELECT dados FROM predios WHERE id = ?', [B.p])).dados).chamados.filter(k => k.mor).length; assert.equal(tot, 11);
});
await teste('envio de arquivo: só foto e PDF de verdade, e só quem é do prédio abre', async () => {
  const d = (t, b) => `data:${t};base64,${Buffer.from(b).toString('base64')}`;
  for (const x of [d('text/html', '<script>1</script>'), d('image/svg+xml', '<svg onload=1>'), d('image/png', '<script>1</script>'), d('application/pdf', 'MZ'), 'x', null, {}]) assert.equal((await A.s.post('/api/arquivos', { predio: A.p, dados: x })).st, 400);
  const png = d('image/png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('<script>alert(1)</script>')]));
  const { url } = await A.s.post('/api/arquivos', { predio: A.p, dados: png });
  const r = await A.s.get('/' + url); assert.equal(r.st, 200); assert.equal(r.cab.get('content-type'), 'image/png'); assert.ok(r.cab.get('content-security-policy').includes('sandbox')); assert.equal(r.cab.get('x-content-type-options'), 'nosniff');
  assert.equal((await B.s.get('/' + url)).st, 404); assert.equal((await new Pessoa().get('/' + url)).st, 401);
  assert.equal(statSync(pasta).mode & 0o77, 0);
});
await teste('senha errada: trava por tentativas, avisa a dona e não tranca quem está em outro endereço', async () => {
  const mau = new Pessoa(); let st;
  for (let i = 0; i < 9; i++) st = (await entrarDona(mau, { senha: 'chute' + i })).st;
  assert.equal(st, 429); assert.equal((await entrarDona(mau)).st, 429);
  /* inventar o começo da lista de endereços não escapa da trava */
  assert.equal((await mau.post('/api/entrar', { perfil: 'admin', email: 'dona@exemplo.com', senha: 'x' }, { 'X-Forwarded-For': '1.2.3.4, ' + mau.ip })).st, 429);
  assert.equal((await entrarDona(new Pessoa())).st, 200);
  const l = (await dona.get('/api/estado')).log.filter(x => x.a.includes('recusada')); assert.ok(l.length >= 8 && l.some(x => x.ip === mau.ip));
  for (let i = 0; i < 6; i++) { const m = new Pessoa(); for (let k = 0; k < 7; k++) st = (await m.post('/api/entrar', { perfil: 'zelador', codigo: B.codigo, pessoa: B.zid, senha: 'chute' + k })).st; }
  assert.equal(st, 429, 'ataque vindo de muitos endereços também trava');
});
await teste('senhas fáceis são recusadas e a senha guardada não pode ser lida', async () => {
  for (const s of ['Senha12345', 'admin1234', 'zelador1', 'Sindico2026', '12345678', 'abcd1234', 'a1a1a1a1', 'curta1']) assert.equal((await dona.post(`/api/predios/${A.p}/pessoas`, { nome: 'x', papel: 'zelador', senha: s })).st, 400, s);
  assert.ok((await um('SELECT GROUP_CONCAT(senha) AS s FROM usuarios')).s.split(',').every(x => x.startsWith('s2$')));
  assert.ok(!(await dona.get('/api/estado')).texto.includes('s2$')); assert.ok(!saida.includes('Varanda'));
});
await teste('senha no formato antigo continua valendo e é atualizada na entrada', async () => {
  const { scryptSync } = await import('node:crypto'), sal = Buffer.alloc(16, 7);
  await db.query('UPDATE usuarios SET senha = ? WHERE id = ?', [`s1$${sal.toString('base64')}$${scryptSync('Escada7731', sal, 32, { N: 16384, r: 8, p: 1 }).toString('base64')}`, A.zid]);
  assert.equal((await new Pessoa().post('/api/entrar', { perfil: 'zelador', codigo: A.codigo, pessoa: A.zid, senha: 'Escada7731' })).st, 200);
  assert.ok((await um('SELECT senha FROM usuarios WHERE id = ?', [A.zid])).senha.startsWith('s2$'));
});
await teste('verificação em duas etapas: liga, exige o número, não repete e aceita código de reserva uma vez', async () => {
  const outra = new Pessoa(); await entrarDona(outra);
  assert.equal((await dona.post('/api/minha-verificacao/preparar', { senha: 'errada' })).st, 403);
  const { chave, endereco } = await dona.post('/api/minha-verificacao/preparar', { senha: 'Varanda90417' }); assert.ok(endereco.includes(chave));
  assert.equal((await dona.post('/api/minha-verificacao/ligar', { verificacao: '000000' === numero(chave) ? '000001' : '000000' })).st, 403);
  const usado = numero(chave, -1), r = await dona.post('/api/minha-verificacao/ligar', { verificacao: usado }); assert.equal(r.reserva.length, 8, r.erro);
  assert.equal((await outra.get('/api/versoes')).st, 401, 'os outros aparelhos saem');
  const x = new Pessoa(); let e = await entrarDona(x); assert.equal(e.st, 401); assert.equal(e.duas, true); assert.equal(x.c, undefined);
  assert.equal((await entrarDona(x, { verificacao: usado })).st, 401, 'número já usado');
  const n = numero(chave); assert.equal((await entrarDona(x, { verificacao: n })).st, 200); assert.equal((await entrarDona(new Pessoa(), { verificacao: n })).st, 401);
  assert.equal((await entrarDona(new Pessoa(), { verificacao: r.reserva[0].toLowerCase() })).st, 200); assert.equal((await entrarDona(new Pessoa(), { verificacao: r.reserva[0] })).st, 401);
  const g = await um("SELECT * FROM usuarios WHERE perfil = 'admin'"); assert.ok(!JSON.stringify(g).includes(chave) && !g.duas_etapas_reserva.includes(r.reserva[1]));
  assert.equal((await x.post('/api/minha-verificacao/desligar', { senha: 'Varanda90417', verificacao: '123' })).st, 403);
});
await teste('sessão: trocar a senha derruba os outros aparelhos, e conta parada pede para entrar de novo', async () => {
  const z2 = new Pessoa(); await z2.post('/api/entrar', { perfil: 'sindico', codigo: A.codigo, pessoa: A.sid, senha: 'Jardineira31' });
  assert.equal((await A.s.post('/api/minha-senha', { atual: 'Jardineira31', nova: 'Quintal6620' })).st, 200);
  assert.equal((await z2.get('/api/versoes')).st, 401); assert.equal((await A.s.get('/api/versoes')).st, 200);
  await db.query("UPDATE sessoes s JOIN usuarios u ON u.id = s.usuario_id SET s.vista_em = UTC_TIMESTAMP() - INTERVAL 13 HOUR WHERE u.perfil = 'admin' OR u.id = ?", [A.sid]);
  assert.equal((await dona.get('/api/versoes')).st, 401); assert.equal((await A.s.get('/api/versoes')).st, 200);
  const saiu = A.s.c; await A.s.post('/api/sair'); A.s.c = saiu; assert.equal((await A.s.get('/api/versoes')).st, 401);
});
await teste('atalhos do celular: cada um com a sua figurinha, e só o código público entra no endereço', async () => {
  const x = new Pessoa(), tk = 'a1'.repeat(8);
  for (const [k, q, fim] of [['administrador', '', ''], ['administrador', '?p=plataforma', '?p=plataforma'], ['zelador', '?p=plataforma', ''], ['morador', '?p=' + tk, '?p=' + tk], ['morador', '?p=' + encodeURIComponent(XSS), ''], ['morador', '', '']]) {
    const r = await x.get(`/${k}${q}`); assert.equal(r.st, 200); assert.ok(r.texto.includes(`href="/atalho-${k}.webmanifest${fim}"`) && !r.texto.includes(XSS), k + q);
    const m = await x.get(`/atalho-${k}.webmanifest${q}`); assert.equal(m.start_url, `/${k}${fim}`); assert.equal(m.scope, '/' + k);
    for (const i of m.icons) assert.equal((await x.get(i.src)).st, 200, i.src);
  }
  const b = await x.get('/zelador/'); assert.equal(b.st, 302); assert.equal(b.cab.get('location'), '/zelador');
  assert.equal((await x.get('/zeladores')).st, 404); assert.ok(!(await x.get('/')).texto.includes('webmanifest"'));
});
await teste('quem não entrou na conta não faz o servidor receber arquivos grandes', async () => {
  const st = await new Promise((s, n) => { const r = http.request({ host: '127.0.0.1', port: PORTA, path: '/api/arquivos', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': 8e6 } }, x => { s(x.statusCode); r.destroy(); }); r.on('error', n); r.write('{'); });
  assert.equal(st, 401);
});
await teste('dona sem senha e sem celular volta pela configuração do servidor, uma vez só', async () => {
  await desligar(); await ligar({ ADMIN_SENHA: 'Telhado55813', ADMIN_REDEFINIR: 'vez-1' });
  const x = new Pessoa(); assert.equal((await entrarDona(x)).st, 401); assert.equal((await entrarDona(x, { senha: 'Telhado55813' })).st, 200);
  assert.equal((await x.post('/api/minha-senha', { atual: 'Telhado55813', nova: 'Claraboia7712' })).st, 200);
  await desligar(); await ligar({ ADMIN_SENHA: 'Telhado55813', ADMIN_REDEFINIR: 'vez-1' });
  assert.equal((await entrarDona(new Pessoa(), { senha: 'Telhado55813' })).st, 401); assert.equal((await entrarDona(new Pessoa(), { senha: 'Claraboia7712' })).st, 200);
});
await teste('nenhuma falha interna apareceu durante os ataques', () => assert.ok(!/falha (GET|POST)/.test(saida), saida.split('\n').filter(l => l.startsWith('falha')).join('\n')));

await desligar(); await db.end();
console.log(`\n${ok} passaram, ${ruins} falharam`);
process.exit(ruins ? 1 : 0);
