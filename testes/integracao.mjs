/* Os 14 testes da ordem de integração, contra a central de teste e um banco de verdade.
   Precisa de um MySQL/MariaDB local e de um usuário que possa criar o banco "raiox_teste" (ele é APAGADO e recriado a cada vez).
   DB_HOST=127.0.0.1 DB_USER=raiox DB_SENHA=... npm test */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import mysql from 'mysql2/promise';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORTA = 3199, PC = 8199, SITE = `http://127.0.0.1:${PORTA}`, CENTRAL = `http://127.0.0.1:${PC}`, BANCO = 'raiox_teste';
const { DB_HOST = '127.0.0.1', DB_PORT = '3306', DB_USER = 'raiox', DB_SENHA = '' } = process.env;
const CHAVE = 'wl_' + 'T'.repeat(40), SEGREDO = 'segredo-de-teste', CNPJ = '11222333000181', CPF = '52998224725', CPF2 = '11144477735';
const db = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_SENHA, multipleStatements: true, dateStrings: true });
await db.query(`DROP DATABASE IF EXISTS ${BANCO}; CREATE DATABASE ${BANCO} CHARACTER SET utf8mb4; USE ${BANCO}`);

const espera = ms => new Promise(r => setTimeout(r, ms));
let site, central, saida = '';
async function ligar(arquivo, args, env, pronto) {
  const p = spawn(process.execPath, [arquivo, ...args], { cwd: raiz, env: { PATH: process.env.PATH, ...env } });
  p.stdout.on('data', d => { p.log = (p.log ?? '') + d; saida += d; }); p.stderr.on('data', d => { p.log = (p.log ?? '') + d; saida += d; });
  for (let i = 0; i < 80; i++) { if (p.log?.includes(pronto)) return p; if (p.exitCode !== null) break; await espera(100); }
  throw new Error('não ligou: ' + arquivo + '\n' + p.log);
}
const desligar = p => new Promise(r => { if (p.exitCode !== null) return r(); p.on('exit', r); p.kill('SIGTERM'); });
const ligarCentral = async () => { central = await ligar('testes/central-de-teste.mjs', ['--porta', String(PC), '--aviso', SITE + '/api/avisos-central', '--dominio', 'raio-xpredial.com.br'], {}, 'segredo:'); };
const pasta = mkdtempSync(path.join(tmpdir(), 'raiox-'));
const ligarSite = async (cobranca = 'central', mais = {}) => {
  site = await ligar('servidor/index.mjs', [], { ...ENV_SITE(cobranca), ...mais }, 'no ar na porta');
  await espera(300);
};
const ENV_SITE = cobranca => ({ PORT: String(PORTA), SITE_URL: 'https://raio-xpredial.com.br', COBRANCA: cobranca, CENTRAL_URL: CENTRAL, CENTRAL_CHAVE: CHAVE, CENTRAL_SEGREDO: SEGREDO,
    SEGREDO_SITE: 'x'.repeat(40), DB_HOST, DB_PORT, DB_USER, DB_SENHA, DB_NAME: BANCO, PASTA_ARQUIVOS: pasta, ADMIN_EMAIL: 'dona@exemplo.com', ADMIN_SENHA: 'Varanda90417' });

/* um navegador por pessoa: guarda só o cookie */
class Pessoa {
  async pedir(m, u, b) {
    const ini = Date.now();
    const r = await fetch(SITE + u, { method: m, headers: { ...(b ? { 'Content-Type': 'application/json' } : {}), ...(this.c ? { Cookie: this.c } : {}) }, body: b ? JSON.stringify(b) : undefined, redirect: 'manual' });
    const c = r.headers.get('set-cookie'); if (c) this.c = c.split(';')[0];
    assert.ok(Date.now() - ini < 5000, `${u} demorou ${Date.now() - ini} ms`); // um aviso não pode ficar esperando o pedido que o causou
    return { st: r.status, ...(await r.json().catch(() => ({}))) };
  }
  get(u) { return this.pedir('GET', u); }
  post(u, b = {}) { return this.pedir('POST', u, b); }
}
const chamarCentral = async (m, u, b) => (await fetch(CENTRAL + u, { method: m, headers: { Authorization: 'Bearer ' + CHAVE }, body: b && JSON.stringify(b) })).json();
const simular = (acao, codigo) => chamarCentral('POST', '/_teste/' + acao, { codigo });
let n = 0;
const torre = (unid, nome = 'Torre A') => ({ id: 't' + ++n, nome, unid, pav: 10 });
const predio = nome => ({ nome, sistemas: [{ id: 's1', cat: 'elev', nome: 'Elevadores', tw: '', qtd: 2, local: '' }], plano: [{ id: 'p1', sis: 's1', ativ: 'Verificar', freq: 7, resp: 'Zelador', ultima: '' }], docs: [], check: ['Bombas'], extra: [], seq: 1 });
const cadastro = (email, extra = {}) => ({ chave: randomBytes(20).toString('hex'), nome: 'Condomínio ' + email.split('@')[0], documento: CNPJ, resp: 'Maria Souza', email, tel: '11999990000', senha: 'Janela48291', forma: 'UNDEFINED', torres: [torre(90)], predio: predio('X'), aceite: { cpf: CPF, ok: true, dia: 10, end: 'Rua Exemplo, 100, São Paulo/SP' }, ...extra });
const assinar = async (email, extra) => { const p = new Pessoa(), r = await p.post('/api/assinar', cadastro(email, extra)); return [p, r]; };
const cnpj = i => { const d = String(20000000 + i).padStart(8, '0') + '0001'; const dv = s => { let p = 2, t = 0; for (let k = s.length - 1; k >= 0; k--) { t += s[k] * p; p = p === 9 ? 2 : p + 1; } return (t * 10) % 11 % 10; }; const a = d + dv(d); return a + dv(a); };
const nVendas = async () => (await chamarCentral('GET', '/api/v1/vendas')).total;
const tem = async p => (await p.get('/api/estado')).acesso;

let ok = 0, ruins = 0;
async function teste(nome, fn) { try { await fn(); ok++; console.log('✓ ' + nome); } catch (e) { ruins++; console.log('✗ ' + nome + '\n   ' + (e.stack ?? e).split('\n').slice(0, 6).join('\n   ')); } }

try {
  await ligarCentral(); await ligarSite();
  const dona = new Pessoa(); assert.equal((await dona.post('/api/entrar', { perfil: 'admin', email: 'dona@exemplo.com', senha: 'Varanda90417' })).st, 200);

  await teste('0. ligação: produtos enviados, ping e aviso de teste', async () => {
    assert.deepEqual((await chamarCentral('GET', '/api/v1/produtos')).produtos.map(p => [p.codigo, p.valor, p.ciclo, p.dias_teste]), [['torre-100', 119.9, 'MONTHLY', 7], ['torre-200', 199.9, 'MONTHLY', 7], ['torre-201', 249.9, 'MONTHLY', 7]]);
    assert.equal((await dona.get('/api/admin/ligacao')).cobranca_pronta, true);
    assert.equal((await chamarCentral('POST', '/_teste/aviso', {})).site_respondeu, 200);
  });

  let ana, venda;
  await teste('1. comprar, pagar e ver o acesso liberado sozinho', async () => {
    const [a0] = await assinar('ana@exemplo.com', { documento: cnpj(1) }); // teste grátis
    assert.equal(await tem(a0), true);
    // sem teste grátis (o mesmo CNPJ já usou): só entra depois de pagar
    const [p, r] = await assinar('ana2@exemplo.com', { documento: cnpj(1), torres: [torre(100), torre(101, 'Torre B')] });
    assert.equal(r.st, 200); assert.equal(r.assinatura.situacao, 'aguardando'); assert.equal(r.assinatura.valor, 295.82);
    assert.equal(await tem(p), false); assert.equal((await p.get('/api/estado')).predios.length, 0);
    const v = await simular('pagar', r.assinatura.codigo); assert.equal(v.site_respondeu, 200);
    assert.equal(await tem(p), true); assert.equal((await p.get('/api/estado')).predios.length, 1);
    ana = p; venda = r.assinatura;
  });

  await teste('2. CPF errado: mensagem clara e nenhuma cobrança', async () => {
    const antes = await nVendas(), [, r] = await assinar('erro@exemplo.com', { documento: '12345678900' });
    assert.equal(r.st, 422); assert.match(r.erro, /CPF ou CNPJ inválido/); assert.equal(await nVendas(), antes);
    assert.equal((await db.query("SELECT COUNT(*) n FROM usuarios WHERE email='erro@exemplo.com'"))[0][0].n, 0);
  });

  await teste('3. dois cliques em comprar: um pedido só', async () => {
    const antes = await nVendas(), corpo = cadastro('duplo@exemplo.com', { documento: cnpj(3) });
    const rs = await Promise.all([1, 2, 3].map(() => new Pessoa().post('/api/assinar', corpo)));
    assert.deepEqual(rs.map(r => r.st), [200, 200, 200]); assert.equal(new Set(rs.map(r => r.assinatura.codigo)).size, 1);
    assert.equal(await nVendas(), antes + 1);
    assert.equal((await db.query("SELECT COUNT(*) n FROM clientes WHERE email='duplo@exemplo.com'"))[0][0].n, 1);
  });

  await teste('4. preço ou produto trocado no navegador não muda o valor', async () => {
    const [, r] = await assinar('esperto@exemplo.com', { documento: cnpj(4), valor: 1, desconto: 100, itens: [{ produto: 'torre-100', quantidade: 1 }], torres: [{ ...torre(350), valor: 1, produto: 'torre-100' }] });
    assert.equal(r.assinatura.valor, 249.9); assert.deepEqual(r.assinatura.itens, [{ produto: 'torre-201', quantidade: 1 }]);
    assert.equal((await chamarCentral('GET', '/api/v1/vendas/' + r.assinatura.codigo)).valor, 249.9);
  });

  await teste('5. aviso com assinatura errada: 401 e nada liberado', async () => {
    const [p, r] = await assinar('falso@exemplo.com', { documento: cnpj(1) });
    const corpo = JSON.stringify({ aviso: 99, evento: 'paga', codigo: r.assinatura.codigo, referencia: r.assinatura.referencia, acesso: true });
    const mandar = (seg, hora) => fetch(SITE + '/api/avisos-central', { method: 'POST', body: corpo, headers: { 'X-Central-Hora': String(hora), 'X-Central-Assinatura': createHmac('sha256', seg).update(`${hora}.${corpo}`).digest('hex') } }).then(x => x.status);
    const agora = Math.floor(Date.now() / 1000);
    assert.equal(await mandar('outro', agora), 401); assert.equal(await mandar(SEGREDO, agora - 900), 401);
    assert.equal((await fetch(SITE + '/api/avisos-central', { method: 'POST', body: corpo })).status, 401); assert.equal((await fetch(SITE + '/api/avisos-central')).status, 405);
    // mesmo assinado, um aviso mentiroso não libera: vale a consulta à central
    assert.equal(await mandar(SEGREDO, agora), 200);
    assert.equal(await tem(p), false);
  });

  await teste('6. o mesmo aviso duas vezes não muda o resultado', async () => {
    const foto = async () => (await db.query('SELECT codigo,itens,valor,situacao,acesso,acesso_ate,vencimento,pago_em,primeiro_pago_em FROM pedidos WHERE codigo=?', [venda.codigo]))[0];
    const antes = await foto(), corpo = JSON.stringify({ aviso: 1, evento: 'paga', codigo: venda.codigo, referencia: venda.referencia }), hora = String(Math.floor(Date.now() / 1000));
    for (let i = 0; i < 2; i++) assert.equal((await fetch(SITE + '/api/avisos-central', { method: 'POST', body: corpo, headers: { 'X-Central-Hora': hora, 'X-Central-Assinatura': createHmac('sha256', SEGREDO).update(`${hora}.${corpo}`).digest('hex') } })).status, 200);
    assert.deepEqual(await foto(), antes);
  });

  await teste('7. reembolso corta o acesso; no boleto aparece o endereço para informar a conta', async () => {
    const [p, r] = await assinar('boleto@exemplo.com', { documento: cnpj(7), forma: 'BOLETO' });
    await simular('pagar', r.assinatura.codigo); assert.equal(await tem(p), true);
    const a = await p.post(`/api/assinatura/${r.assinatura.referencia}/reembolsar`); assert.equal(a.st, 200, a.erro);
    assert.equal(a.acesso, false); assert.match(a.atual.estorno_link, /devolver=1/); assert.equal(await tem(p), false);
    const [p2, r2] = await assinar('pix@exemplo.com', { documento: cnpj(8), forma: 'PIX' });
    await simular('pagar', r2.assinatura.codigo); const b = await p2.post(`/api/assinatura/${r2.assinatura.referencia}/reembolsar`);
    assert.equal(b.acesso, false); assert.equal(b.atual.estorno_link, null);
    // depois de 7 dias o site recusa e indica a WL Central
    const [p3, r3] = await assinar('tarde@exemplo.com', { documento: cnpj(9) }); await simular('pagar', r3.assinatura.codigo);
    await db.query('UPDATE pedidos SET pago_em = pago_em - INTERVAL 9 DAY, primeiro_pago_em = primeiro_pago_em - INTERVAL 9 DAY WHERE codigo=?', [r3.assinatura.codigo]);
    assert.equal((await p3.post(`/api/assinatura/${r3.assinatura.referencia}/reembolsar`)).st, 409);
    const d = await dona.post(`/api/admin/vendas/${r3.assinatura.referencia}/estornar`); assert.equal(d.st, 409); assert.match(d.erro, /WL Central/);
  });

  await teste('8. vencer e fim do prazo cortam o acesso; pagar de novo devolve', async () => {
    const [p, r] = await assinar('vence@exemplo.com', { documento: cnpj(10) });
    await simular('pagar', r.assinatura.codigo); assert.equal(await tem(p), true);
    await simular('vencer', r.assinatura.codigo); assert.equal(await tem(p), false); assert.equal((await p.get('/api/assinatura')).atual.situacao, 'atrasada');
    await simular('pagar', r.assinatura.codigo); assert.equal(await tem(p), true);
    await simular('fim', r.assinatura.codigo); assert.equal(await tem(p), false);
  });

  await teste('extra. 30 dias de atraso cancelam a assinatura; 29 dias não; pagar recomeça a conta', async () => {
    const abrir = async (mail, i) => { const [p, r] = await assinar(mail, { documento: cnpj(i) }); await simular('pagar', r.assinatura.codigo); await simular('vencer', r.assinatura.codigo); return [p, r.assinatura]; };
    const [p1, a1] = await abrir('mes@exemplo.com', 50), [p2, a2] = await abrir('quase@exemplo.com', 51), [p3, a3] = await abrir('pagou@exemplo.com', 52);
    const dia = n => new Date(Date.now() - n * 864e5).toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' });
    for (const [a, d] of [[a1, 30], [a2, 29], [a3, 45]]) await chamarCentral('POST', '/_teste/vencimento', { codigo: a.codigo, vencimento: dia(d) });
    for (const p of [p1, p2, p3]) await p.post('/api/assinatura/conferir');
    // o terceiro paga, mas o aviso se perde: o site ainda acha que ele deve
    await db.query('UPDATE pedidos SET atraso_desde = ? WHERE referencia = ?', [dia(45), a3.referencia]);
    await chamarCentral('POST', '/_teste/pagar_sem_aviso', { codigo: a3.codigo });
    await desligar(site); await db.query("DELETE FROM ajustes WHERE nome = 'ultima_conferencia'");
    await new Promise((ok, ruim) => { const f = spawn(process.execPath, ['--input-type=module', '-e', "const c = await import('./servidor/cobranca.mjs'); await c.conferenciaDiaria(); process.exit(0)"], { cwd: raiz, stdio: 'inherit', env: { PATH: process.env.PATH, ...ENV_SITE('central') } }); f.on('exit', c => c ? ruim(new Error('conferência: ' + c)) : ok()); });
    await ligarSite();
    const sit = async p => (await p.get('/api/assinatura')).pedidos[0].situacao;
    assert.equal(await sit(p1), 'cancelada'); assert.equal(await sit(p2), 'atrasada'); assert.equal(await sit(p3), 'ativa'); assert.equal(await tem(p3), true);
  });

  await teste('9. compra anterior continua valendo com o pedido novo cancelado', async () => {
    const [p, r] = await assinar('antigo@exemplo.com', { documento: cnpj(11) });
    await simular('pagar', r.assinatura.codigo);
    assert.equal((await p.post(`/api/assinatura/${r.assinatura.referencia}/cancelar`)).acesso, true);
    const semNumero = await p.post('/api/assinatura/comprar', { chave: randomBytes(20).toString('hex'), documento: cnpj(11), cep: '17605-310', numero: ' ', forma: 'PIX' }); assert.equal(semNumero.st, 400); assert.match(semNumero.erro, /CEP/);
    const novo = await p.post('/api/assinatura/comprar', { chave: randomBytes(20).toString('hex'), documento: cnpj(11), cep: '17605-310', numero: '88', forma: 'PIX' });
    assert.equal(novo.st, 200, novo.erro); assert.notEqual(novo.codigo, r.assinatura.codigo); assert.equal(novo.situacao, 'aguardando');
    await p.post(`/api/assinatura/${novo.referencia}/cancelar`); assert.equal(await tem(p), true);
  });

  await teste('10. ninguém mexe no que é de outro; Financeiro só para a administração', async () => {
    const [b] = await assinar('bia@exemplo.com', { documento: cnpj(12) });
    for (const a of ['cancelar', 'reembolsar']) assert.equal((await b.post(`/api/assinatura/${venda.referencia}/${a}`)).st, 404);
    const pid = (await ana.get('/api/estado')).predios[0].id;
    assert.equal((await b.get('/api/predios/' + pid)).st, 404); assert.equal((await b.post(`/api/predios/${pid}/alteracoes`, { valores: { nome: 'x' } })).st, 404); assert.equal((await b.post(`/api/predios/${pid}/torres`, { torres: [torre(1)] })).st, 404);
    for (const u of ['/api/admin/resumo', '/api/admin/vendas', '/api/admin/ligacao']) { assert.equal((await b.get(u)).st, 403); assert.equal((await new Pessoa().get(u)).st, 401); }
    assert.equal((await b.post(`/api/admin/vendas/${venda.referencia}/estornar`)).st, 403);
    assert.equal((await dona.get('/api/admin/vendas')).st, 200); assert.ok((await dona.get('/api/admin/resumo')).recebido > 0);
    // zelador: registra a ronda, mas não vê a assinatura nem apaga o plano
    const pes = await ana.post(`/api/predios/${pid}/pessoas`, { nome: 'José Zelador', papel: 'zelador', senha: 'Escada7731' }); assert.equal(pes.st, 200, pes.erro);
    const cod = (await ana.get('/api/estado')).predios[0].codigo, z = new Pessoa(), lista = await z.post('/api/entrada/predio', { codigo: cod });
    const jose = lista.pessoas.find(x => x.nome === 'José Zelador');
    assert.equal((await z.post('/api/entrar', { perfil: 'zelador', codigo: cod, pessoa: jose.id, senha: 'errada' })).st, 401);
    assert.equal((await z.post('/api/entrar', { perfil: 'zelador', codigo: cod, pessoa: jose.id, senha: 'Escada7731' })).st, 200);
    assert.equal((await z.get('/api/assinatura')).st, 403); assert.equal((await z.post(`/api/predios/${pid}/pessoas`, { nome: 'x', papel: 'sindico', senha: 'Portao5521' })).st, 403);
    await z.post(`/api/predios/${pid}/alteracoes`, { listas: { rondas: { ups: [{ id: 'r1', data: '2026-12-25', res: [] }], del: [] }, plano: { ups: [{ id: 'p1', ultima: '2026-12-25', ativ: 'trocado' }], del: ['p1'] } }, valores: { nome: 'trocado' } });
    const d = (await ana.get('/api/estado')).predios[0]; assert.equal(d.rondas.length, 1); assert.equal(d.plano[0].ultima, '2026-12-25'); assert.equal(d.plano[0].ativ, 'Verificar'); assert.notEqual(d.nome, 'trocado');
  });

  await teste('13. torre a mais e torre a menos mudam o valor da cobrança', async () => {
    const p = (await ana.get('/api/estado')).predios[0], valor = async () => (await chamarCentral('GET', '/api/v1/vendas/' + venda.codigo)).valor;
    const tres = [...p.tw, torre(300, 'Torre C')]; const r = await ana.post(`/api/predios/${p.id}/torres`, { torres: tres }); assert.equal(r.st, 200, r.erro);
    assert.equal(await valor(), 505.74); assert.equal((await ana.get('/api/assinatura')).atual.valor, 505.74); // 249,90 + 80% de (199,90 + 119,90)
    await ana.post(`/api/predios/${p.id}/torres`, { torres: p.tw.slice(0, 1) }); assert.equal(await valor(), 119.9);
    // uma torre de 249,90 e duas de 119,90: a maior paga cheio, as outras têm 20%
    await ana.post(`/api/predios/${p.id}/torres`, { torres: [100, 300, 100].map((u, i) => torre(u, 'T' + i)) }); assert.equal(await valor(), 441.74);
    assert.equal((await ana.post(`/api/predios/${p.id}/torres`, { torres: [] })).st, 400);
  });

  await teste('14. teste grátis termina sem pagamento: acesso cai e nada se perde', async () => {
    const [p, r] = await assinar('teste@exemplo.com', { documento: cnpj(14) }); assert.equal(r.assinatura.situacao, 'teste');
    const pid = (await p.get('/api/estado')).predios[0].id;
    const foto = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const arq = await p.post('/api/arquivos', { predio: pid, dados: foto }); assert.equal(arq.st, 200, arq.erro);
    await p.post(`/api/predios/${pid}/alteracoes`, { listas: { os: { ups: [{ id: 'o1', titulo: 'Bomba', rel: { fotos: [arq.url] } }], del: [] } } });
    await simular('vencer', r.assinatura.codigo);
    assert.equal(await tem(p), false); assert.equal((await p.get('/api/predios/' + pid)).st, 402); assert.equal((await p.post(`/api/predios/${pid}/alteracoes`, { valores: { ano: 1 } })).st, 402);
    assert.equal((await p.get(`/api/predios/${pid}?copia=1`)).os.length, 1); // ainda pode baixar a cópia
    assert.equal((await ana.pedir('GET', '/' + arq.url)).st, 404);
    await simular('pagar', r.assinatura.codigo); const d = (await p.get('/api/estado')).predios[0]; assert.equal(d.os[0].rel.fotos[0], arq.url);
    const [, r2] = await assinar('teste2@exemplo.com', { documento: cnpj(14) }); assert.equal(r2.assinatura.teste_ate, null); // sem segundo teste
  });

  await teste('extra. o CPF e o CNPJ não ficam gravados em lugar nenhum', async () => {
    const [ts] = await db.query('SHOW TABLES'); for (const t of ts.map(x => Object.values(x)[0])) { const s = JSON.stringify((await db.query('SELECT * FROM ' + t))[0]); for (const d of [CPF, CNPJ, cnpj(1), cnpj(14)]) assert.ok(!s.includes(d), t); }
    for (const x of [CPF, cnpj(1), CHAVE, SEGREDO]) assert.ok(!site.log.includes(x));
    const pg = await (await fetch(SITE + '/')).text(); assert.ok(!pg.includes(CHAVE) && !pg.includes(SEGREDO));
    for (const u of ['/servidor/config.mjs', '/package.json', '/.env', '/testes/central-de-teste.mjs', '/img/../package.json', '/node_modules/mysql2/package.json']) assert.equal((await fetch(SITE + u)).status, 404, u);
  });

  await teste('extra. contrato: sem aceite, dia ou endereço não assina; o quadro-resumo guarda o que foi contratado', async () => {
    const A = cadastro('x@exemplo.com').aceite; for (const m of [{ ok: false }, { dia: 0 }, { dia: 29 }, { dia: 'x' }, { end: '' }]) assert.equal((await assinar('contrato@exemplo.com', { documento: cnpj(70), aceite: { ...A, ...m } }))[1].st, 400, JSON.stringify(m));
    const [p, r] = await assinar('contrato@exemplo.com', { documento: cnpj(70), torres: [torre(90), torre(150, 'Torre B')] }); assert.equal(r.st, 200, r.erro);
    assert.equal(r.assinatura.vencimento.slice(8), '10'); // a primeira mensalidade cai no dia escolhido
    const e = await p.get('/api/estado'), a = e.clientes[0].aceite; assert.equal(a.ver, '2.3'); assert.match(a.hash, /^[0-9a-f]{64}$/); assert.equal(a.q.valor, 295.82); assert.equal(a.q.dia, 10); assert.deepEqual(a.q.torres.map(t => t.unid), [90, 150]); assert.ok(a.q.teste && a.q.venc);
    await p.post(`/api/predios/${e.predios[0].id}/torres`, { torres: [torre(90)] }); assert.equal((await p.get('/api/estado')).clientes[0].aceite.q.torres.length, 2); // mudar depois não altera o contrato aceito
  });

  await teste('extra. aviso perdido: a conferência recupera', async () => {
    const [p, r] = await assinar('perdido@exemplo.com', { documento: cnpj(1) });
    await db.query("UPDATE pedidos SET codigo=NULL, link=NULL WHERE codigo=?", [r.assinatura.codigo]); // como se a resposta tivesse se perdido
    const v = await simular('pagar', r.assinatura.codigo); assert.equal(v.site_respondeu, 200);
    await db.query("UPDATE pedidos SET acesso=0, situacao='aguardando', codigo=NULL WHERE referencia=?", [r.assinatura.referencia]);
    assert.equal((await p.post('/api/assinatura/conferir')).acesso, true);
  });

  await teste('extra. administradora: a WL cadastra, ela assina a carteira, prédio novo só entra na conta quando liberado', async () => {
    const c = await dona.post('/api/admin/clientes', { tipo: 'Administradora', nome: 'Carteira Exemplo', resp: 'Marina', email: 'carteira@exemplo.com', tel: '1133334444', senha: 'Carteira123' }); assert.equal(c.st, 200, c.erro);
    for (const i of [1, 2]) assert.equal((await dona.post('/api/predios', { cliente: c.id, predio: predio('Prédio ' + i), torres: [torre(90)] })).st, 200);
    const m = new Pessoa(); assert.equal((await m.post('/api/entrar', { perfil: 'adm', email: 'carteira@exemplo.com', senha: 'Carteira123' })).st, 200); assert.equal(await tem(m), false);
    const semCel = await m.post('/api/assinatura/comprar', { chave: randomBytes(20).toString('hex'), documento: CPF2, forma: 'BOLETO', aceite: { nome: 'Marina Lima', cpf: CPF, cargo: 'Sócia', ok: true, dia: 5, end: 'Av. Exemplo, 1' } }); assert.equal(semCel.st, 400); assert.match(semCel.erro, /celular com DDD/);
    const a = await m.post('/api/assinatura/comprar', { tel: '(11) 98888-7777', chave: randomBytes(20).toString('hex'), documento: CPF2, forma: 'BOLETO', aceite: { nome: 'Marina Lima', cpf: CPF, cargo: 'Sócia', ok: true, dia: 5, end: 'Av. Exemplo, 1' } }); assert.equal(a.st, 200, a.erro); assert.equal(a.valor, 215.82);
    assert.equal(a.vencimento.slice(8), '05');
    const novo = await m.post('/api/predios', { predio: predio('Prédio 3'), torres: [torre(150)] }); assert.equal(novo.st, 200, novo.erro); assert.equal((await m.get('/api/assinatura')).atual.valor, 215.82);
    assert.equal((await m.post(`/api/predios/${novo.id}/liberar`)).st, 403); assert.equal((await dona.post(`/api/predios/${novo.id}/liberar`)).st, 200);
    assert.equal((await m.get('/api/assinatura')).atual.valor, 391.74);
  });

  await teste('extra. cortesias: desconto e isenção, só pela administração, com prazo que acaba sozinho', async () => {
    const dar = b => dona.post('/api/admin/cortesias', { prazo: '3', ...b }), ver = async (cliente, percentual) => (await dona.get('/api/admin/cortesias')).cortesias.find(k => k.cliente === cliente && k.percentual === percentual), CL = 'Condomínio cortesia';
    const naCentral = async cod => (await chamarCentral('GET', '/api/v1/vendas/' + cod));
    const [p, r] = await assinar('cortesia@exemplo.com', { documento: cnpj(40), torres: [torre(150), torre(150, 'Torre B')] }), cod = r.assinatura.codigo;
    const { cid } = (await p.get('/api/estado')).sess, pr = (await p.get('/api/estado')).predios[0]; assert.equal((await naCentral(cod)).valor, 359.82);
    // só a administração, e só com dados válidos
    assert.equal((await p.post('/api/admin/cortesias', { cliente: cid, percentual: 100, prazo: '1' })).st, 403); assert.equal((await p.get('/api/admin/cortesias')).st, 403); assert.equal((await new Pessoa().get('/api/admin/cortesias')).st, 401);
    for (const b of [{ percentual: 0 }, { percentual: 101 }, { percentual: 10.5 }, { percentual: 50, prazo: '5' }, { percentual: 50, prazo: 'data', fim: '2020-01-01' }, { percentual: 50, prazo: 'data', fim: '2099-02-31' }]) assert.equal((await dar({ cliente: cid, ...b })).st, 400, JSON.stringify(b));
    assert.equal((await dar({ cliente: cid, percentual: 50, predio: (await ana.get('/api/estado')).predios[0].id })).st, 404);
    assert.equal((await dar({ cliente: cid, percentual: 99 })).st, 409); // abaixo de R$ 5,00
    assert.equal((await dona.get('/api/admin/cortesias')).cortesias.length, 0);
    // prazo que acaba antes da próxima cobrança não teria efeito
    assert.equal((await dar({ cliente: cid, percentual: 50, prazo: 'data', fim: new Date().toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' }) })).st, 409);
    // 50% sobre o que sobra depois dos 20% da segunda torre; a maior cortesia vale, sem somar
    assert.equal((await dar({ cliente: cid, percentual: 50 })).st, 200); assert.equal((await naCentral(cod)).valor, 179.91); const meia = await ver(CL, 50);
    assert.equal((await dar({ cliente: cid, percentual: 75, predio: pr.id, torre: pr.tw[1].id })).st, 200); assert.equal((await naCentral(cod)).valor, 139.93); const b75 = await ver(CL, 75);
    const a = await p.get('/api/assinatura'); assert.equal(a.atual.valor, 139.93); assert.equal(a.carrinho.desconto_demais, 39.98); assert.equal(a.carrinho.cortesia, 219.89); assert.ok(!JSON.stringify(a).includes('motivo'));
    // a cortesia acompanha a mudança de torres
    await p.post(`/api/predios/${pr.id}/torres`, { torres: [...pr.tw, torre(90, 'Torre C')] }); assert.equal((await naCentral(cod)).valor, 187.89);
    await p.post(`/api/predios/${pr.id}/torres`, { torres: pr.tw });
    assert.equal((await dona.post(`/api/admin/cortesias/${b75.id}/encerrar`)).st, 200); assert.equal((await naCentral(cod)).valor, 179.91);
    // o prazo acaba: a rotina do servidor devolve o valor normal
    await db.query('UPDATE cortesias SET fim = CURDATE() - INTERVAL 2 DAY WHERE id = ?', [meia.id]);
    Object.assign(process.env, { SITE_URL: 'https://raio-xpredial.com.br', CENTRAL_URL: CENTRAL, CENTRAL_CHAVE: CHAVE, CENTRAL_SEGREDO: SEGREDO, SEGREDO_SITE: 'x'.repeat(40), DB_HOST, DB_PORT, DB_USER, DB_SENHA, DB_NAME: BANCO });
    const { acertarCortesias } = await import('../servidor/cobranca.mjs'), { pool } = await import('../servidor/banco.mjs');
    await acertarCortesias(); await pool.end();
    assert.equal((await naCentral(cod)).valor, 359.82); assert.equal((await p.get('/api/assinatura')).atual.valor, 359.82); assert.equal((await ver(CL, 50)).st, 'terminada');
    // isenção com assinatura em andamento: avisa antes, depois cancela a cobrança e mantém o acesso
    const av = await dar({ cliente: cid, percentual: 100 }); assert.equal(av.st, 409); assert.equal(av.encerra, true); assert.equal((await naCentral(cod)).situacao, 'teste');
    assert.equal((await dar({ cliente: cid, percentual: 100, encerrar: true })).st, 200); assert.equal((await naCentral(cod)).situacao, 'cancelada'); assert.equal(await tem(p), true); assert.equal((await p.get('/api/assinatura')).isento, true);
    const compra = () => p.post('/api/assinatura/comprar', { chave: randomBytes(20).toString('hex'), documento: cnpj(40), forma: 'PIX' }); assert.equal((await compra()).st, 409);
    await db.query('UPDATE cortesias SET fim = CURDATE() - INTERVAL 2 DAY WHERE id = ?', [(await ver(CL, 100)).id]);
    assert.equal(await tem(p), false); assert.ok((await p.get('/api/assinatura')).isencao_fim); assert.equal((await compra()).valor, 359.82);
    // isenção de quem nunca assinou, só de uma torre: a torre nova não pode derrubar o acesso
    const c = await dona.post('/api/admin/clientes', { tipo: 'Administradora', nome: 'Cliente Isento', resp: 'Rui', email: 'isento@exemplo.com', tel: '1133334444', senha: 'Carteira123' }), m = new Pessoa();
    const x = await dona.post('/api/predios', { cliente: c.id, predio: predio('Prédio isento'), torres: [torre(90)] }); await m.post('/api/entrar', { perfil: 'adm', email: 'isento@exemplo.com', senha: 'Carteira123' }); assert.equal(await tem(m), false);
    assert.equal((await dar({ cliente: c.id, percentual: 100, prazo: 'sem', predio: x.id, torre: x.tw[0].id })).st, 200); assert.equal(await tem(m), true);
    const t = await m.post(`/api/predios/${x.id}/torres`, { torres: [...x.tw, torre(90, 'Torre B')] }); assert.equal(t.st, 409); assert.match(t.erro, /isenção/); assert.equal(await tem(m), true);
    assert.equal((await dona.post(`/api/admin/cortesias/${(await ver('Cliente Isento', 100)).id}/encerrar`)).st, 200); assert.equal(await tem(m), false);
  });

  await teste('extra. cadastro sem assinatura: espera a cortesia de 2 meses, usa sem cobrança e fecha no fim', async () => {
    const antes = await nVendas(), p = new Pessoa(), dados = email => ({ nome: 'Condomínio Espera', resp: 'Lia Prado', email, tel: '11999990000', senha: 'Janela48291', torres: [torre(90)], predio: predio('X') });
    for (const b of [{ resp: 'Lia' }, { email: 'x' }, { tel: '123' }, { senha: 'curta' }, { torres: [] }]) assert.ok((await new Pessoa().post('/api/cadastro', { ...dados('ruim@exemplo.com'), ...b })).st >= 400, JSON.stringify(b));
    assert.equal((await p.post('/api/cadastro', dados('espera@exemplo.com'))).st, 200);
    assert.equal((await new Pessoa().post('/api/cadastro', dados('espera@exemplo.com'))).st, 409);
    const e = await p.get('/api/estado'); assert.equal(e.acesso, false); assert.equal(e.predios.length, 0); assert.equal((await p.get('/api/cartilha')).st, 402);
    const esperando = async () => (await dona.get('/api/admin/cortesias')).clientes.filter(c => c.esperando).map(c => c.email);
    assert.ok((await esperando()).includes('espera@exemplo.com')); assert.ok(!(await esperando()).includes('cortesia@exemplo.com'));
    assert.equal((await p.post('/api/admin/cortesias', { cliente: e.sess.cid, percentual: 100, prazo: '2' })).st, 403);
    assert.equal((await dona.post('/api/admin/cortesias', { cliente: e.sess.cid, percentual: 100, prazo: '2' })).st, 200);
    assert.equal(await tem(p), true); assert.equal((await p.get('/api/estado')).predios.length, 1); assert.ok(!(await esperando()).includes('espera@exemplo.com'));
    await db.query('UPDATE cortesias SET fim = CURDATE() - INTERVAL 2 DAY WHERE cliente_id = ?', [e.sess.cid]);
    assert.equal(await tem(p), false); assert.ok((await p.get('/api/assinatura')).isencao_fim); assert.equal(await nVendas(), antes);
  });

  await teste('extra. fim de contrato: 60 dias, avisos por e-mail, backup da administração e exclusão só do cliente certo', async () => {
    const cartas = []; let recusar = false;
    const smtp = net.createServer(s => { let dados = false, buf = '', m = null; s.on('error', () => {}); s.write('220 teste\r\n');
      s.on('data', d => { buf += d; for (let i; (i = buf.indexOf('\r\n')) >= 0;) { const l = buf.slice(0, i); buf = buf.slice(i + 2);
        if (dados) { if (l === '.') { dados = false; cartas.push(m); s.write('250 ok\r\n'); } else m.corpo += l + '\n'; continue; }
        if (/^RCPT/i.test(l)) { if (recusar) { s.write('550 nao\r\n'); continue; } m = { para: /<(.*)>/.exec(l)[1], corpo: '' }; }
        if (/^DATA/i.test(l)) { dados = true; s.write('354 ok\r\n'); } else s.write(/^QUIT/i.test(l) ? '221 ok\r\n' : '250 ok\r\n'); } }); });
    await new Promise(r => smtp.listen(2599, '127.0.0.1', r));
    const rotina = (comEmail = true, mais = {}) => new Promise((r, x) => { const p = spawn(process.execPath, ['--input-type=module', '-e', "const {rotinaDeEncerramento}=await import('./servidor/encerramento.mjs');const {pool}=await import('./servidor/banco.mjs');await rotinaDeEncerramento();await pool.end();process.exit(0)"],
      { cwd: raiz, env: { PATH: process.env.PATH, ...ENV_SITE('central'), ...(comEmail ? { EMAIL_HOST: '127.0.0.1', EMAIL_PORTA: '2599', EMAIL_REMETENTE: 'avisos@exemplo.com' } : {}), ...mais } }); p.stderr.on('data', d => { saida += d; }); p.on('exit', c => c ? x(new Error('rotina')) : r()); });
    const conta = async (t, c) => (await db.query(`SELECT COUNT(*) AS n FROM ${t} WHERE cliente_id = ?`, [c]))[0][0].n, cli = async c => (await db.query('SELECT * FROM clientes WHERE id = ?', [c]))[0][0];
    const [p, r] = await assinar('fim@exemplo.com', { documento: cnpj(60) }), [v] = await assinar('vizinho@exemplo.com', { documento: cnpj(61) });
    const e = await p.get('/api/estado'), cid = e.sess.cid, vid = (await v.get('/api/estado')).sess.cid, foto = 'data:image/png;base64,iVBORw0KGgo=';
    const f = await p.post('/api/arquivos', { predio: e.predios[0].id, dados: foto }); assert.equal(f.st, 200, f.erro);
    const [[arq]] = await db.query('SELECT id FROM arquivos WHERE cliente_id = ?', [cid]), disco = path.join(pasta, arq.id.slice(0, 2), arq.id); assert.ok(existsSync(disco));
    await rotina(); assert.equal((await cli(cid)).fim_em, null); const antes = cartas.length;
    // cancelou no teste e o acesso acabou: a contagem começa
    await p.post(`/api/assinatura/${r.assinatura.referencia}/cancelar`); await simular('fim', r.assinatura.codigo); assert.equal(await tem(p), false);
    await rotina(false); assert.ok((await cli(cid)).fim_em); assert.equal(cartas.length, antes);
    // sem e-mail nada é apagado, por mais velho que seja
    await db.query('UPDATE clientes SET fim_em = CURDATE() - INTERVAL 200 DAY WHERE id = ?', [cid]); await rotina(false); assert.equal(await conta('predios', cid), 1);
    // e-mail recusado também não vale como aviso
    recusar = true; await rotina(); recusar = false; assert.equal(await conta('predios', cid), 1); assert.equal((await db.query('SELECT COUNT(*) AS n FROM emails WHERE cliente_id = ?', [cid]))[0][0].n, 0);
    // o aviso sai para o cliente e para a dona, uma vez só, e ainda faltam 10 dias
    await db.query('UPDATE clientes SET fim_em = CURDATE() - INTERVAL 200 DAY WHERE id = ?', [cid]); await rotina(); await rotina();
    assert.deepEqual(cartas.slice(antes).map(c => c.para).sort(), ['dona@exemplo.com', 'fim@exemplo.com', 'fim@exemplo.com']); assert.equal(cartas.slice(antes).filter(c => /Subject: Sua assinatura do Raio-X Predial foi cancelada/.test(c.corpo)).length, 1); assert.equal(await conta('predios', cid), 1);
    const t = (await dona.get('/api/estado')).clientes.find(c => c.id === cid), hj = new Date(Date.now() + 10 * 864e5).toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' }); assert.equal(t.exclui, hj); assert.equal(t.copia, '');
    assert.equal((await p.post(`/api/admin/clientes/${cid}/copia`)).st, 403); assert.equal((await dona.post(`/api/admin/clientes/${cid}/copia`)).st, 200); assert.equal((await dona.post(`/api/admin/clientes/${vid}/copia`)).st, 409);
    assert.ok((await dona.get('/api/estado')).clientes.find(c => c.id === cid).copia); assert.equal((await p.get(`/api/predios/${e.predios[0].id}?copia=1`)).st, 200);
    // central fora do ar na última conferência: não apaga
    await db.query('UPDATE emails SET enviado_em = NOW() - INTERVAL 11 DAY WHERE cliente_id = ?', [cid]);
    await rotina(true, { CENTRAL_URL: 'http://127.0.0.1:1' }); assert.equal(await conta('predios', cid), 1); assert.ok(existsSync(disco));
    // quem assina de novo não perde nada; quem não assina tem os dados apagados, e só ele
    const [q, rq] = await assinar('voltou@exemplo.com', { documento: cnpj(62) }), qid = (await q.get('/api/estado')).sess.cid; await q.post(`/api/assinatura/${rq.assinatura.referencia}/cancelar`); await rotina(); assert.ok((await cli(qid)).fim_em);
    await db.query('UPDATE clientes SET fim_em = CURDATE() - INTERVAL 200 DAY WHERE id = ?', [qid]); await rotina(); await db.query('UPDATE emails SET enviado_em = NOW() - INTERVAL 11 DAY WHERE cliente_id = ?', [qid]);
    const nova = await q.post('/api/assinatura/comprar', { chave: randomBytes(20).toString('hex'), documento: cnpj(62), forma: 'PIX', tel: '11988887777' }); assert.equal(nova.st, 200, nova.erro);
    const vizinho = await conta('predios', vid); await rotina();
    assert.equal(await conta('predios', qid), 1); assert.equal((await cli(qid)).fim_em, null); assert.equal(await conta('predios', vid), vizinho); assert.equal(await tem(v), true);
    for (const x of ['predios', 'usuarios', 'arquivos', 'registros']) assert.equal(await conta(x, cid), 0, x); assert.ok(!existsSync(disco));
    const c = await cli(cid); assert.ok(c.excluido_em && c.aceite && !c.tel); assert.equal(await conta('pedidos', cid), 1); assert.equal((await p.get('/api/assinatura')).st, 401);
    // compra e exclusão ao mesmo tempo: quem chega depois espera e respeita quem chegou antes
    const vencido = async (mail, i) => { const [x, rx] = await assinar(mail, { documento: cnpj(i) }), id = (await x.get('/api/estado')).sess.cid; await x.post(`/api/assinatura/${rx.assinatura.referencia}/cancelar`); await rotina(); await db.query('UPDATE clientes SET fim_em = CURDATE() - INTERVAL 200 DAY WHERE id = ?', [id]); await rotina(); return [x, id, rx.assinatura.referencia]; };
    const [, id1, ref1] = await vencido('corrida1@exemplo.com', 64), [x2, id2] = await vencido('corrida2@exemplo.com', 65);
    for (const id of [id1, id2]) await db.query('UPDATE emails SET enviado_em = NOW() - INTERVAL 11 DAY WHERE cliente_id = ?', [id]);
    await db.query('BEGIN'); await db.query('SELECT id FROM clientes WHERE id = ? FOR UPDATE', [id1]); let parou = false; const vai = rotina().then(() => { parou = true; }); await espera(1500); assert.equal(parou, false, 'a exclusão tinha de esperar');
    await db.query("INSERT INTO pedidos (referencia, cliente_id, usuario_id, chave, itens, valor, forma, doc_resumo, criado_em) SELECT 'RXP-CORRIDA', cliente_id, usuario_id, 'corrida', itens, valor, forma, doc_resumo, NOW() FROM pedidos WHERE referencia = ?", [ref1]); await db.query('COMMIT'); await vai;
    assert.equal(await conta('predios', id1), 1); assert.equal((await cli(id1)).excluido_em, null); assert.equal(await conta('predios', id2), 0); await db.query("DELETE FROM pedidos WHERE referencia = 'RXP-CORRIDA'");
    const [x3, id3] = await vencido('corrida3@exemplo.com', 66), n3 = await conta('pedidos', id3); await db.query('BEGIN'); await db.query('UPDATE clientes SET excluido_em = NOW() WHERE id = ?', [id3]);
    const tarde = x3.post('/api/assinatura/comprar', { chave: randomBytes(20).toString('hex'), documento: cnpj(66), forma: 'PIX' }); await espera(700); await db.query('COMMIT'); assert.equal((await tarde).st, 410); assert.equal(await conta('pedidos', id3), n3);
    assert.equal((await x2.get('/api/assinatura')).st, 401);
    // cobrança: 6 e 3 dias antes, no dia, e a cada 3 dias de atraso até o cancelamento
    const { avisoDaVez } = await import('../servidor/encerramento.mjs'), dias = new Map(); for (let d = -8; d <= 29; d++) { const v = avisoDaVez('2027-01-10', new Date(Date.UTC(2027, 0, 10 + d)).toISOString().slice(0, 10)); if (v && !dias.has(v)) dias.set(v, d); }
    assert.deepEqual([...dias.values()], [-6, -3, 0, 1, 4, 7, 10, 13, 16, 19, 22, 25, 28]);
    const [, rv] = await assinar('vencendo@exemplo.com', { documento: cnpj(71) }), nv = cartas.length;
    for (const d of [3, 0]) { await db.query('UPDATE pedidos SET vencimento = ?, atraso_desde = NULL WHERE referencia = ?', [new Date(Date.now() + d * 864e5).toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' }), rv.assinatura.referencia]); await rotina(); await rotina(); }
    assert.equal(cartas.slice(nv).filter(c => c.para === 'vencendo@exemplo.com').length, 2);
    // atraso: um aviso por etapa, com as datas certas
    const [, ra] = await assinar('devendo@exemplo.com', { documento: cnpj(63) }), n0 = cartas.length, dia = n => new Date(Date.now() - n * 864e5).toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' });
    for (const d of [2, 11, 12, 26]) { await db.query('UPDATE pedidos SET atraso_desde = ? WHERE referencia = ?', [dia(d), ra.assinatura.referencia]); await rotina(); await rotina(); }
    assert.equal(cartas.slice(n0).filter(c => c.para === 'devendo@exemplo.com').length, 4); // a data do atraso mudou a cada volta: um aviso para cada
    // com o e-mail ligado, a cópia do contrato aceito chega inteira ao e-mail do cadastro
    await desligar(site); await ligarSite('central', { EMAIL_HOST: '127.0.0.1', EMAIL_PORTA: '2599', EMAIL_REMETENTE: 'avisos@exemplo.com' });
    const [, rc] = await assinar('copia@exemplo.com', { documento: cnpj(72) }); assert.equal(rc.st, 200, rc.erro); await espera(800);
    const copia = cartas.filter(c => c.para === 'copia@exemplo.com'); assert.equal(copia.length, 1);
    const cab = copia[0].corpo, corpo = /base64/i.test(cab) ? Buffer.from(cab.split('\n\n').slice(1).join(''), 'base64').toString() : Buffer.from(cab.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString();
    assert.match(corpo, /QUADRO-RESUMO/); assert.match(corpo, /14\.1\. Fica eleito o foro da comarca de São Paulo/); assert.doesNotMatch(corpo, /\*\*[A-Z]/); // sem marcas de negrito (o CPF vai mascarado, com asteriscos)
    // EMAIL_TESTE: uma mensagem só, mesmo religando o site
    for (let i = 0; i < 2; i++) { await desligar(site); await ligarSite('central', { EMAIL_HOST: '127.0.0.1', EMAIL_PORTA: '2599', EMAIL_REMETENTE: 'avisos@exemplo.com', EMAIL_TESTE: 'provador@exemplo.com' }); await espera(800); }
    assert.equal(cartas.filter(c => c.para === 'provador@exemplo.com').length, 1);
    await desligar(site); await ligarSite();
    smtp.close();
  });

  await teste('extra. relatórios: semanal, mensal com fotos, anual em janeiro, lembrete e limpeza dos 12 meses', async () => {
    const cartas = []; let recusar = false;
    const smtp = net.createServer(s => { let dados = false, buf = '', m = null; s.on('error', () => {}); s.write('220 teste\r\n');
      s.on('data', d => { buf += d; for (let i; (i = buf.indexOf('\r\n')) >= 0;) { const l = buf.slice(0, i); buf = buf.slice(i + 2);
        if (dados) { if (l === '.') { dados = false; cartas.push(m); s.write('250 ok\r\n'); } else m.corpo.push(l); continue; }
        if (/^RCPT/i.test(l)) { if (recusar) { s.write('550 nao\r\n'); continue; } m = { para: /<(.*)>/.exec(l)[1], corpo: [] }; }
        if (/^DATA/i.test(l)) { dados = true; s.write('354 ok\r\n'); } else s.write(/^QUIT/i.test(l) ? '221 ok\r\n' : '250 ok\r\n'); } }); });
    await new Promise(r => smtp.listen(2598, '127.0.0.1', r));
    // a rotina roda com o relógio adiantado: dia é a data em que ela acredita estar
    const rotina = (dia, comEmail = true) => new Promise((r, x) => { const p = spawn(process.execPath, ['--input-type=module', '-e', `const n=Date.now,dif=Date.parse('${dia}T15:00:00Z')-n();Date.now=()=>n()+dif;const {rotinaDeRelatorios}=await import('./servidor/relatorios.mjs');const {pool}=await import('./servidor/banco.mjs');await rotinaDeRelatorios();await pool.end();process.exit(0)`],
      { cwd: raiz, env: { PATH: process.env.PATH, ...ENV_SITE('central'), ...(comEmail ? { EMAIL_HOST: '127.0.0.1', EMAIL_PORTA: '2598', EMAIL_REMETENTE: 'avisos@exemplo.com' } : {}) } }); p.stderr.on('data', d => { saida += d; }); p.on('exit', c => c ? x(new Error('rotina')) : r()); });
    const [p, r] = await assinar('relatorio@exemplo.com', { documento: cnpj(80) }); assert.equal(r.st, 200, r.erro);
    const e = await p.get('/api/estado'), pid = e.predios[0].id, foto = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const F = []; for (let i = 0; i < 4; i++) F.push((await p.post('/api/arquivos', { predio: pid, dados: foto })).url);
    const gravar = listas => p.post(`/api/predios/${pid}/alteracoes`, { listas: Object.fromEntries(Object.entries(listas).map(([k, ups]) => [k, { ups }])), mapas: { vi: { s1: { est: 'Bom', obs: 'ok', fotos: [F[3]], data: '2026-01-01' } } } });
    const os = (id, o) => ({ id, num: 'OS-' + id, titulo: 'Serviço ' + id, sis: '', tipo: 'Corretiva', prio: 'Média', resp: 'Zelador', status: 'Concluída', criada: '2026-01-01', concl: '2026-01-01', custo: '10', ...o });
    assert.equal((await gravar({ rondas: [{ id: 'r1', data: '2026-01-01', turno: 'manha', ini: '07:00:00', hora: '07:20', autor: 'Zé', fch: '1999-01-01', res: [{ it: 'Bomba', ok: false, obs: 'ruído', fotos: [F[0]] }, { it: 'Portão', ok: true }] }],
      os: [os('a', { rel: { feito: 'x', fotos: [F[1]] } }), os('b', { rel: { art: 'ART 123', fotos: [F[2]] } }), os('c', { status: 'Aberta', concl: '' })],
      chamados: [{ id: 'c1', data: '2026-01-01', titulo: 'Fechado', status: 'Encerrado' }, { id: 'c2', data: '2026-01-01', titulo: 'Aberto', status: 'Novo' }],
      docs: [{ id: 'd1', tipo: 'AVCB', emissao: '2020-01-01', validade: '2021-01-01', anexos: [] }] })).st, 200);
    const ver = async () => { const [[x]] = await db.query('SELECT dados, relatorio_falha AS f FROM predios WHERE id = ?', [pid]); return { ...JSON.parse(x.dados), f: x.f }; }, ids = l => (l ?? []).map(x => x.id).join();
    const hj = new Date().toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' }), ano = Number(hj.slice(0, 4)), mes = hj.slice(0, 7), d0 = await ver();
    assert.equal(d0.rondas[0].fch, hj); assert.equal(d0.os[0].fch, hj); assert.equal(d0.os[2].fch, undefined); assert.equal(d0.chamados[1].fch, undefined); // quem marca o dia é o servidor
    const mais = n => { const [a, m] = mes.split('-').map(Number), t = a * 12 + m - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; }, assunto = c => c.corpo.join('\n'), semanal = c => /Relatorio semana /.test(assunto(c)), lembrete = c => /text\/plain/.test(assunto(c)) && !/application\/pdf/.test(assunto(c)), todas = () => cartas.filter(c => c.para === 'relatorio@exemplo.com'), minhas = () => todas().filter(c => !semanal(c) && !lembrete(c));
    const n0 = async () => (await db.query('SELECT COUNT(*) AS n FROM arquivos WHERE predio_id = ?', [pid]))[0][0].n;
    // no próprio mês não sai nada; sem e-mail, também não, e nada é apagado
    await rotina(hj); assert.equal(minhas().length, 0); await rotina(mais(20) + '-05', false); assert.equal((await ver()).rondas.length, 1);
    // recusado: marca a falha e guarda tudo
    recusar = true; await rotina(mais(1) + '-02'); recusar = false; assert.ok((await ver()).f); assert.equal((await dona.get('/api/estado')).predios.find(x => x.id === pid).relf, (await ver()).f);
    // no mês seguinte, um relatório só, com o PDF em anexo
    await rotina(mais(1) + '-02'); await rotina(mais(1) + '-02'); const virou = mes.slice(5) === '12'; assert.equal(minhas().length, virou ? 2 : 1); assert.match(assunto(minhas()[0]), /application\/pdf/); assert.equal((await ver()).f, null);
    // na segunda seguinte, um relatório da semana, uma vez só
    const dia = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10), semana = dia(hj, -((new Date(hj + 'T12:00:00Z').getUTCDay() + 6) % 7));
    const daSemana = () => todas().filter(c => assunto(c).includes(`Relatorio semana ${semana} `)); assert.equal(daSemana().length, 0);
    await rotina(dia(semana, 7)); await rotina(dia(semana, 8)); assert.equal(daSemana().length, 1); assert.match(assunto(daSemana()[0]), /application\/pdf/);
    // 12 meses completos ainda guardados; 10 dias antes da virada sai o lembrete, uma vez só, e nada é apagado antes dele completar 10 dias
    await rotina(mais(12) + '-15'); assert.equal(todas().filter(lembrete).length, 0); await rotina(mais(12) + '-28'); await rotina(mais(12) + '-28'); assert.equal(todas().filter(lembrete).length, 1); assert.equal((await ver()).rondas.length, 1);
    await rotina(mais(13) + '-02'); assert.equal((await ver()).rondas.length, 1); await rotina(mais(13) + '-12'); assert.equal(todas().filter(lembrete).length, 1); const d = await ver();
    assert.equal(ids(d.rondas), ''); assert.equal(ids(d.os), 'b,c'); assert.equal(ids(d.chamados), 'c2'); assert.equal(ids(d.docs), 'd1'); assert.deepEqual(d.vi.s1.fotos, []); assert.equal(d.vi.s1.est, 'Bom');
    assert.equal(await n0(), 1); assert.equal((await fetch(`${SITE}/${F[2]}`)).status, 401); assert.equal((await p.get('/' + F[2])).st, 200); assert.equal((await p.get('/' + F[0])).st, 404);
    const anuais = minhas().filter(c => /anual/i.test(assunto(c)) || /Relatorio \d{4} /.test(assunto(c))); assert.equal(anuais.length, new Set([ano, ...(Number(mais(13).slice(0, 4)) - 1 > ano ? [ano + 1] : [])]).size);
    // baixar pela tela: só quem é da administração do prédio, só períodos válidos
    assert.equal((await p.get(`/api/predios/${pid}/relatorio/${mes}`)).st, 200); assert.equal((await p.get(`/api/predios/${pid}/relatorio/2026-13`)).st, 400); assert.equal((await p.get(`/api/predios/${pid}/relatorio/${semana}`)).st, 200); assert.equal((await p.get(`/api/predios/${pid}/relatorio/${dia(semana, -6)}`)).st, 400); assert.notEqual((await ana.get(`/api/predios/${pid}/relatorio/${mes}`)).st, 200);
    // em cada folha, na lateral, que relatório é e quem baixou
    const pdf = Buffer.from(await (await fetch(`${SITE}/api/predios/${pid}/relatorio/${mes}`, { headers: { Cookie: p.c } })).arrayBuffer()), folhas = [];
    for (let i = 0; (i = pdf.indexOf('stream\n', i)) >= 0; i += 7) { if (pdf.subarray(i - 3, i).toString() === 'end') continue; try { const t = inflateSync(pdf.subarray(i + 7)).toString('latin1'); if (/ T[jm]/.test(t)) folhas.push(t); } catch {} }
    assert.ok(folhas.length); for (const t of folhas) assert.match(t, /Relatório mensal de manutenção baixado por /);
    smtp.close();
  });

  await teste('11. com a central desligada o site segue no ar e a compra pede para tentar de novo', async () => {
    await desligar(central); assert.equal((await fetch(SITE + '/')).status, 200); assert.equal(await tem(ana), true);
    const corpo = cadastro('fora@exemplo.com', { documento: cnpj(20) }), p = new Pessoa(), r = await p.post('/api/assinar', corpo);
    assert.equal(r.st, 503); assert.match(r.erro, /Tente de novo em instantes/); assert.equal(await tem(p), false);
    const [antes] = (await db.query("SELECT p.referencia FROM pedidos p JOIN clientes c ON c.id=p.cliente_id WHERE c.email='fora@exemplo.com'"))[0];
    await ligarCentral(); await desligar(site); await ligarSite();
    const r2 = await p.post('/api/assinar', corpo); assert.equal(r2.st, 200, r2.erro); assert.equal(r2.assinatura.referencia, antes.referencia); assert.equal(await nVendas(), 1);
  });

  await teste('12. COBRANCA=fechada: ninguém compra, nem chamando o servidor direto', async () => {
    await desligar(site); await ligarSite('fechada'); const antes = await nVendas();
    const [, r] = await assinar('fechada@exemplo.com', { documento: cnpj(30) }); assert.equal(r.st, 403); assert.match(r.erro, /em breve/);
    assert.equal((await ana.post('/api/assinatura/comprar', { chave: 'a'.repeat(30), documento: CNPJ, forma: 'PIX' })).st, 403); assert.equal(await nVendas(), antes);
    assert.match(await (await fetch(SITE + '/')).text(), /&quot;cobranca&quot;:&quot;fechada&quot;/); assert.equal(await tem(ana), true); // quem já tem acesso continua
  });
} finally {
  if (process.env.VERBOSO || ruins) console.log('\n--- saída dos servidores ---\n' + saida.slice(-4000));
  if (site) await desligar(site); if (central) await desligar(central); await db.end();
}
console.log(`\n${ok} passaram, ${ruins} falharam`);
process.exit(ruins ? 1 : 0);
