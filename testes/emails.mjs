/* Tela "E-mails" da administração e e-mails de cobrança, com um servidor de e-mail de mentira. Banco "raiox_teste_email", APAGADO e recriado a cada vez.
   DB_USER=raiox DB_SENHA=... npm run test:emails */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), PORTA = 3297, PC = 8297, PS = 2697, SITE = `http://127.0.0.1:${PORTA}`, CENTRAL = `http://127.0.0.1:${PC}`, BANCO = 'raiox_teste_email';
const { DB_HOST = '127.0.0.1', DB_PORT = '3306', DB_USER = 'raiox', DB_SENHA = '' } = process.env, CHAVE = 'wl_' + 'T'.repeat(40);
const db = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_SENHA, multipleStatements: true, dateStrings: true });
await db.query(`DROP DATABASE IF EXISTS ${BANCO}; CREATE DATABASE ${BANCO} CHARACTER SET utf8mb4; USE ${BANCO}`);
const espera = ms => new Promise(r => setTimeout(r, ms)), ate = async (f, ms = 6000) => { for (let i = 0; i < ms / 50; i++) { if (await f()) return; await espera(50); } throw new Error('não aconteceu a tempo: ' + f); };
const processos = []; let saida = '';
async function ligar(arquivo, args, env, pronto) {
  const p = spawn(process.execPath, [arquivo, ...args], { cwd: raiz, env: { PATH: process.env.PATH, ...env } }); processos.push(p); p.log = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', d => { p.log += d; saida += d; });
  await ate(() => { if (p.exitCode !== null) throw new Error(p.log); return p.log.includes(pronto); }, 10000); return p;
}
const ENV = { PORT: String(PORTA), SITE_URL: 'https://raio-xpredial.com.br', COBRANCA: 'central', CENTRAL_URL: CENTRAL, CENTRAL_CHAVE: CHAVE, CENTRAL_SEGREDO: 'segredo-de-teste', SEGREDO_SITE: 'x'.repeat(40), DB_HOST, DB_PORT, DB_USER, DB_SENHA, DB_NAME: BANCO,
  PASTA_ARQUIVOS: mkdtempSync(path.join(tmpdir(), 'raiox-em-')), ADMIN_EMAIL: 'dona@exemplo.com', ADMIN_SENHA: 'Varanda90417' };
const CORREIO = { EMAIL_HOST: '127.0.0.1', EMAIL_PORTA: String(PS), EMAIL_REMETENTE: 'suporte@exemplo.com' };

/* servidor de e-mail: guarda o que chega, já decodificado */
const cartas = []; let recusar = false, demora = 0;
const decodificar = s => Buffer.from(s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString();
const smtp = net.createServer(s => { let dados = false, buf = '', m; s.on('error', () => {}); s.write('220 teste\r\n');
  s.on('data', d => { buf += d.toString('latin1'); for (let i; (i = buf.indexOf('\r\n')) >= 0;) { const l = buf.slice(0, i); buf = buf.slice(i + 2);
    if (dados) { if (l === '.') { dados = false; m.texto = decodificar(m.cru); cartas.push(m); setTimeout(() => s.write('250 ok\r\n'), demora); } else m.cru += l + '\n'; continue; }
    if (/^RCPT/i.test(l)) { if (recusar) { s.write('550 nao\r\n'); continue; } m = { para: /<(.*)>/.exec(l)[1], cru: '' }; }
    if (/^DATA/i.test(l)) { dados = true; s.write('354 ok\r\n'); } else s.write(/^QUIT/i.test(l) ? '221 ok\r\n' : '250 ok\r\n'); } }); });
await new Promise(r => smtp.listen(PS, '127.0.0.1', r));
const de = para => cartas.filter(c => c.para === para);

class Pessoa {
  async pedir(m, u, b) {
    const r = await fetch(SITE + u, { method: m, headers: { ...(b ? { 'Content-Type': 'application/json' } : {}), ...(this.c ? { Cookie: this.c } : {}) }, body: b && JSON.stringify(b) }), c = r.headers.get('set-cookie');
    if (c) this.c = c.split(';')[0]; return { st: r.status, r: await r.json().catch(() => ({})) };
  }
  get(u) { return this.pedir('GET', u); } post(u, b = {}) { return this.pedir('POST', u, b); }
}
const simular = async (acao, codigo) => (await fetch(`${CENTRAL}/_teste/${acao}`, { method: 'POST', headers: { Authorization: 'Bearer ' + CHAVE }, body: JSON.stringify({ codigo }) })).json();
const chave = () => randomBytes(20).toString('hex'), dia = n => new Date(Date.now() + n * 864e5).toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' }), br = d => d.split('-').reverse().join('/');
const rotina = () => new Promise((r, x) => { const p = spawn(process.execPath, ['--input-type=module', '-e', "const {rotinaDeEncerramento}=await import('./servidor/encerramento.mjs');await rotinaDeEncerramento();process.exit(0)"], { cwd: raiz, env: { PATH: process.env.PATH, ...ENV, ...CORREIO } }); p.stderr.on('data', d => { saida += d; }); p.on('exit', c => c ? x(new Error('rotina')) : r()); });
async function assinar(email, p = new Pessoa()) {
  const x = await p.post('/api/assinar', { chave: chave(), nome: 'Condomínio ' + email.split('@')[0], documento: '11222333000181', resp: 'Maria Souza', email, tel: '11999990000', senha: 'Janela48291', forma: 'UNDEFINED', torres: [{ id: 't1', nome: 'Torre A', unid: 90, pav: 10 }],
    predio: { nome: 'X', sistemas: [], plano: [], docs: [], check: ['Bombas'], extra: [], seq: 1 }, aceite: { cpf: '52998224725', ok: true, dia: 10, end: 'Rua Exemplo, 100, São Paulo/SP' } });
  assert.equal(x.st, 200, x.r.erro); return [p, x.r.assinatura];
}
let ok = 0, ruins = 0;
async function teste(nome, fn) { try { await fn(); ok++; console.log('✓ ' + nome); } catch (e) { ruins++; console.log('✗ ' + nome + '\n   ' + (e.stack ?? e).split('\n').slice(0, 7).join('\n   ')); } }

try {
  await ligar('testes/central-de-teste.mjs', ['--porta', String(PC), '--aviso', SITE + '/api/avisos-central', '--dominio', 'raio-xpredial.com.br'], {}, 'segredo:');
  let site = await ligar('servidor/index.mjs', [], ENV, 'no ar na porta');
  const dona = new Pessoa(); assert.equal((await dona.post('/api/entrar', { perfil: 'admin', email: 'dona@exemplo.com', senha: 'Varanda90417' })).st, 200);
  const carta = b => ({ chave: chave(), para: 'fulano@exemplo.com', assunto: 'Olá', texto: 'Mensagem', ...b }), lista = async () => (await dona.get('/api/admin/emails')).r;
  await teste('sem e-mail configurado, a tela avisa e nada sai', async () => {
    assert.equal((await lista()).ligado, false); const x = await dona.post('/api/admin/emails', carta()); assert.equal(x.st, 409); assert.match(x.r.erro, /desligado/);
  });
  const religar = async (mais = {}) => { await new Promise(r => { site.on('exit', r); site.kill('SIGTERM'); }); site = await ligar('servidor/index.mjs', [], { ...ENV, ...CORREIO, ...mais }, 'no ar na porta'); };
  await religar({ ENTRADA_EMAIL: 'desligada' });
  const [ana, a] = await assinar('ana@exemplo.com'), [beto, b] = await assinar('beto@exemplo.com'); // Beto usa o mesmo CNPJ: sem teste grátis
  const cid = async p => (await p.get('/api/estado')).r.sess.cid, ida = await cid(ana), idb = await cid(beto), pid = (await ana.get('/api/estado')).r.predios[0].id;

  await teste('entrada da administração por uma internet nova avisa a dona, uma vez; a de sempre, não', async () => {
    const entrar = ip => fetch(SITE + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify({ perfil: 'admin', email: 'dona@exemplo.com', senha: 'Varanda90417' }) });
    const avisos = () => de('dona@exemplo.com').filter(c => /ainda não tinha sido usada/.test(c.texto)).length;
    await db.query("UPDATE registros SET ip = '198.51.100.7' WHERE acao = 'Entrou no sistema'"); const n = avisos();
    assert.equal((await entrar('198.51.100.99')).status, 200); await espera(500); assert.equal(avisos(), n);
    assert.equal((await entrar('203.0.113.5')).status, 200); await ate(() => avisos() === n + 1); assert.match(de('dona@exemplo.com').at(-1).texto, /203\.0\.113\.5/);
    assert.equal((await entrar('203.0.113.6')).status, 200); await espera(500); assert.equal(avisos(), n + 1);
  });
  await religar();
  await teste('código por e-mail: senha certa não basta, o código vale uma vez, 5 erros o derrubam e quem erra a senha não recebe nada', async () => {
    const E = 'dona@exemplo.com', cod = () => /código de entrada é (\d{6})/.exec(de(E).at(-1).texto)[1], n = () => de(E).length;
    const entra = (b = {}) => new Pessoa().post('/api/entrar', { perfil: 'admin', email: E, senha: 'Varanda90417', ...b }), depois = s => db.query(`UPDATE codigos_entrada SET enviado_em = enviado_em - INTERVAL ${s} SECOND`);
    let q = n(); assert.equal((await entra({ senha: 'Errada12345' })).st, 401); await espera(200); assert.equal(n(), q);
    let x = await entra(); assert.equal(x.st, 401); assert.equal(x.r.email, true); assert.equal(x.r.para, 'do***@exemplo.com'); assert.equal(n(), q + 1);
    const c1 = cod(); assert.doesNotMatch(JSON.stringify(x.r), new RegExp(c1)); assert.ok(!JSON.stringify((await db.query('SELECT * FROM codigos_entrada'))[0]).includes(c1));
    await entra(); assert.equal(n(), q + 1, 'dois cliques, um e-mail');
    assert.equal((await entra({ senha: 'Errada12345', verificacao: c1 })).st, 401);
    const ok1 = await entra({ verificacao: ` ${c1.slice(0, 3)} ${c1.slice(3)} ` }); assert.equal(ok1.st, 200, ok1.r.erro); assert.equal((await entra({ verificacao: c1 })).st, 401, 'código usado');
    await entra(); const c2 = cod(), errado = c2 === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) assert.equal((await entra({ verificacao: errado })).st, 401);
    assert.match((await entra({ verificacao: c2 })).r.erro, /venceu/);
    await db.query('UPDATE codigos_entrada SET envios = 1'); await religar();
    await entra({ outro: true }); const c3 = cod(); await db.query('UPDATE codigos_entrada SET expira_em = expira_em - INTERVAL 11 MINUTE'); assert.match((await entra({ verificacao: c3 })).r.erro, /venceu/);
    await entra(); const c4 = cod(); await depois(40); await entra({ outro: true }); const c5 = cod(); if (c4 !== c5) assert.equal((await entra({ verificacao: c4 })).st, 401); assert.equal((await entra({ verificacao: c5 })).st, 200);
    q = n(); for (let i = 0; i < 4; i++) { await depois(70); x = await entra({ outro: true }); } assert.equal(x.st, 429); assert.ok(n() - q < 4);
    assert.ok(!JSON.stringify((await db.query('SELECT * FROM mensagens'))[0]).includes('código de entrada'));
  });
  await religar();
  await teste('código por e-mail: se o envio falha, ninguém entra só com a senha; a emergência no servidor libera', async () => {
    await db.query('DELETE FROM codigos_entrada'); recusar = true; const e = { perfil: 'admin', email: 'dona@exemplo.com', senha: 'Varanda90417' };
    try { const x = await new Pessoa().post('/api/entrar', e); assert.equal(x.st, 503); assert.equal((await new Pessoa().post('/api/entrar', { ...e, verificacao: '000000' })).st, 401); } finally { recusar = false; }
    await religar({ ENTRADA_EMAIL: 'desligada' }); assert.equal((await new Pessoa().post('/api/entrar', e)).st, 200); await religar();
  });
  await teste('código por e-mail: síndico com e-mail não escapa pelo código do prédio nem pela tela de assinar', async () => {
    const [u] = (await db.query("SELECT u.id, p.codigo FROM usuarios u JOIN predios p ON p.id = u.predio_id WHERE u.email = 'ana@exemplo.com'"))[0], senha = 'Janela48291';
    for (const b of [{ codigo: u.codigo, pessoa: u.id }, { email: 'ana@exemplo.com' }]) { const x = await new Pessoa().post('/api/entrar', { perfil: 'sindico', senha, ...b }); assert.equal(x.st, 401); assert.equal(x.r.email, true); }
    await db.query("UPDATE usuarios SET criado_em = criado_em - INTERVAL 1 DAY WHERE email = 'ana@exemplo.com'");
    const p = new Pessoa(); await assert.rejects(assinar('ana@exemplo.com', p)); assert.equal(p.c, undefined);
  });
  await teste('código por e-mail: o zelador com e-mail entra só com a senha', async () => {
    const x = await ana.post(`/api/predios/${pid}/pessoas`, { nome: 'José', papel: 'zelador', senha: 'Escada7731', email: 'jose@exemplo.com' }); assert.equal(x.st, 200, x.r.erro);
    assert.equal((await new Pessoa().post('/api/entrar', { perfil: 'zelador', email: 'jose@exemplo.com', senha: 'Escada7731' })).st, 200); assert.equal(de('jose@exemplo.com').length, 0);
  });
  await teste('só a administração geral entra', async () => {
    for (const [p, st] of [[ana, 403], [new Pessoa(), 401]]) { assert.equal((await p.get('/api/admin/emails')).st, st); assert.equal((await p.get('/api/admin/emails/x')).st, st); assert.equal((await p.post('/api/admin/emails', carta())).st, st); assert.equal((await p.post('/api/admin/emails/relatorio', { chave: chave(), predio: pid, periodo: dia(0).slice(0, 7) })).st, st); }
    assert.equal(de('fulano@exemplo.com').length, 0);
  });
  await teste('e-mail avulso: vai para a pessoa certa, uma vez só, e fica na lista', async () => {
    const c = carta({ cliente: ida, para: '', assunto: 'Aviso\r\nBcc: intruso@exemplo.com', texto: 'Primeira linha\nsegunda <b>linha</b>\n\nVeja: https://exemplo.com/a?b=1&c=2' }), n = de('ana@exemplo.com').length;
    const [x, y] = await Promise.all([dona.post('/api/admin/emails', c), dona.post('/api/admin/emails', c)]); assert.equal(x.st, 200, x.r.erro); assert.equal(y.st, 200); assert.equal((await dona.post('/api/admin/emails', c)).st, 200);
    const l = de('ana@exemplo.com').slice(n); assert.equal(l.length, 1); assert.equal(de('intruso@exemplo.com').length, 0); assert.doesNotMatch(l[0].cru, /^Bcc:/mi);
    assert.match(l[0].texto, /segunda &lt;b&gt;linha&lt;\/b&gt;/); assert.match(l[0].texto, /href="https:\/\/exemplo\.com\/a\?b=1&amp;c=2"/);
    const m = (await lista()).mensagens.find(k => k.id === c.chave); assert.equal(m.st, 'enviado'); assert.equal(m.para, 'ana@exemplo.com'); assert.equal(m.manual, true); assert.match((await dona.get('/api/admin/emails/' + m.id)).r.texto, /Primeira linha\nsegunda/);
    for (const [ruim, r] of [[{ para: 'sem-arroba' }, /válido/], [{ assunto: ' ' }, /assunto/], [{ texto: '' }, /mensagem/], [{ chave: 'x' }, /Atualize/], [{ texto: 'a'.repeat(10001) }, /10\.000/]]) { const z = await dona.post('/api/admin/emails', carta(ruim)); assert.equal(z.st, 400); assert.match(z.r.erro, r); }
  });
  await teste('se o envio falhar, a tela mostra e a nova tentativa manda uma vez', async () => {
    const c = carta({ para: 'falha@exemplo.com' }); recusar = true; assert.equal((await dona.post('/api/admin/emails', c)).st, 502); recusar = false;
    assert.equal((await lista()).mensagens.find(k => k.id === c.chave).st, 'falhou'); assert.equal((await dona.post('/api/admin/emails', c)).r.st, 'enviado'); assert.equal(de('falha@exemplo.com').length, 1);
  });
  await teste('o teste vai só para a dona', async () => {
    const n = cartas.length, x = await dona.post('/api/admin/emails', carta({ cliente: ida, teste: true })); assert.equal(x.r.para, 'dona@exemplo.com'); assert.deepEqual(cartas.slice(n).map(k => k.para), ['dona@exemplo.com']); assert.match(cartas.at(-1).cru, /Subject: .*Teste/);
  });
  await teste('reenvio de relatório: com o PDF, sem contar como envio automático', async () => {
    const conta = async () => (await db.query("SELECT COUNT(*) AS n FROM emails WHERE chave LIKE 'relatorio:%'"))[0][0].n, antes = await conta(), n = de('ana@exemplo.com').length;
    const x = await dona.post('/api/admin/emails/relatorio', { chave: chave(), predio: pid, periodo: dia(0).slice(0, 7) }); assert.equal(x.st, 200, x.r.erro); const l = de('ana@exemplo.com').slice(n);
    assert.equal(l.length, 1); assert.match(l[0].cru, /application\/pdf/); assert.match(l[0].texto, /com o que foi registrado até/); assert.equal(await conta(), antes);
    assert.equal((await dona.post('/api/admin/emails/relatorio', { chave: chave(), predio: pid, periodo: dia(0).slice(0, 4), para: 'outro@exemplo.com' })).st, 200); assert.equal(de('outro@exemplo.com').length, 1);
    for (const periodo of ['2099-01', '2026-13', dia(0).slice(0, 5), 'x']) assert.equal((await dona.post('/api/admin/emails/relatorio', { chave: chave(), predio: pid, periodo })).st, 400, periodo);
    await db.query('UPDATE predios SET liberado_em = NOW() - INTERVAL 3 YEAR WHERE id = ?', [pid]); assert.equal((await dona.post('/api/admin/emails/relatorio', { chave: chave(), predio: pid, periodo: dia(-500).slice(0, 7) })).st, 409); await db.query('UPDATE predios SET liberado_em = NOW() WHERE id = ?', [pid]);
  });
  await teste('pagamento recebido: um e-mail logo depois do aviso da central', async () => {
    const pagos = () => de('beto@exemplo.com').filter(k => /Pagamento recebido/.test(k.texto)); assert.equal(pagos().length, 0);
    await simular('pagar', b.codigo); await ate(() => pagos().length); await rotina(); await espera(300); assert.equal(pagos().length, 1); assert.match(pagos()[0].texto, /R\$\s119,90/); assert.match(pagos()[0].texto, new RegExp(br(dia(0))));
    const m = (await lista()).mensagens.find(k => k.tipo === 'pago'); assert.equal(m.cliente_id, idb); assert.equal(m.manual, false);
  });
  await teste('fatura, atraso e nota fiscal: com o link, e os modelos iguais aos automáticos', async () => {
    const link = 'https://pagar.exemplo.com/i/abc', modelo = async id => (await lista()).clientes.find(k => k.id === ida).modelos.find(k => k.id === id), n = de('ana@exemplo.com').length;
    await db.query('UPDATE pedidos SET vencimento = ?, link = ? WHERE referencia = ?', [dia(5), link, a.referencia]); assert.match((await modelo('fatura')).texto, new RegExp(link)); assert.equal(await modelo('pago'), undefined);
    await rotina(); await rotina(); let l = de('ana@exemplo.com').slice(n); assert.equal(l.length, 1); assert.match(l[0].texto, new RegExp(`href="${link}"[^>]*>Ver boleto, Pix ou cartão</a>`)); assert.match(l[0].texto, new RegExp('vence em ' + br(dia(5))));
    await db.query("UPDATE pedidos SET vencimento = ?, atraso_desde = ?, situacao = 'atrasada' WHERE referencia = ?", [dia(-2), dia(-2), a.referencia]); assert.equal(await modelo('fatura'), undefined); assert.match((await modelo('atraso')).assunto, /Pagamento não recebido/);
    await rotina(); await rotina(); l = de('ana@exemplo.com').slice(n); assert.equal(l.length, 2); assert.match(l[1].texto, /Ainda não recebemos/); assert.match(l[1].texto, new RegExp(link));
    const nb = de('beto@exemplo.com').length; await db.query("UPDATE pedidos SET nota_fiscal = 'https://nota.exemplo.com/1' WHERE referencia = ?", [b.referencia]); await rotina(); await rotina(); assert.deepEqual(de('beto@exemplo.com').slice(nb).map(k => /https:\/\/nota\.exemplo\.com\/1/.test(k.texto)), [true]);
  });
  await teste('dois processos ao mesmo tempo: cada aviso sai uma vez só', async () => {
    await db.query("UPDATE pedidos SET vencimento = ?, atraso_desde = NULL, situacao = 'teste' WHERE referencia = ?", [dia(2), a.referencia]);
    const n = de('ana@exemplo.com').length; demora = 1200; await Promise.all([rotina(), rotina(), rotina()]); demora = 0; assert.equal(de('ana@exemplo.com').length - n, 1);
  });
  await teste('reclamação de morador: avisa a administração, sem o contato e sem link escrito por quem mandou', async () => {
    const tk = 'moradorana0moradorana0'; assert.equal((await ana.post(`/api/predios/${pid}/alteracoes`, { valores: { pub: { on: true, tk } } })).st, 200);
    const n = de('ana@exemplo.com').length, mandar = () => new Pessoa().post(`/api/condomino/${tk}/reclamacao`, { local: 'Garagem', desc: 'Veja: https://mau.exemplo/x', nome: 'Carla', contato: '11988887777' });
    const r = await mandar(); assert.equal(r.st, 200, r.r.erro); await ate(() => de('ana@exemplo.com').length === n + 1);
    const c = de('ana@exemplo.com').at(-1).texto; assert.match(c, /Garagem/); assert.ok(c.includes(r.r.protocolo)); assert.match(c, /#admin-chamados/); assert.ok(!/Carla|98888|https:\/\/mau/.test(c));
    await ana.post(`/api/predios/${pid}/alteracoes`, { valores: { ncfg: { email: false, ev: { chamado: true } } } }); assert.equal((await mandar()).st, 200); await espera(400); assert.equal(de('ana@exemplo.com').length, n + 1);
  });
  await teste('cancelamento: confirma uma vez, e o contrato não fica guardado na lista', async () => {
    const n = de('beto@exemplo.com').length; await beto.post(`/api/assinatura/${b.referencia}/cancelar`); await ate(() => de('beto@exemplo.com').length > n); await rotina(); await espera(300);
    const l = de('beto@exemplo.com').slice(n); assert.equal(l.length, 1); assert.match(l[0].texto, /foi cancelada/);
    const [k] = (await db.query("SELECT texto FROM mensagens WHERE tipo = 'contrato'"))[0]; assert.equal(k.texto, ''); assert.equal((await db.query("SELECT COUNT(*) AS n FROM mensagens WHERE texto LIKE '%11222333000181%'"))[0][0].n, 0);
  });
} finally { for (const p of processos) p.kill('SIGTERM'); smtp.close(); await db.end(); }
if (ruins) console.log('\n--- registro ---\n' + saida.slice(-3000));
console.log(`\n${ok} passaram, ${ruins} falharam`); process.exit(ruins ? 1 : 0);
