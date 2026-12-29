/* Testes das cópias de segurança. Precisa de um MySQL/MariaDB local; os bancos "raiox_teste_cop" e "raiox_teste_cop2" são APAGADOS e recriados.
   DB_USER=raiox DB_SENHA=... npm run test:copias */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, statSync, truncateSync, utimesSync, renameSync, copyFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import mysql from 'mysql2/promise';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), PORTA = 3290, SITE = `http://127.0.0.1:${PORTA}`;
const { DB_HOST = '127.0.0.1', DB_PORT = '3306', DB_USER = 'raiox', DB_SENHA = '' } = process.env;
const db = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_SENHA, multipleStatements: true, dateStrings: true });
for (const b of ['raiox_teste_cop2', 'raiox_teste_cop']) await db.query(`DROP DATABASE IF EXISTS ${b}; CREATE DATABASE ${b} CHARACTER SET utf8mb4; USE ${b}`);
const todas = async (s, p) => (await db.query(s, p))[0];
const base = mkdtempSync(path.join(tmpdir(), 'raiox-cop-')), pasta = path.join(base, 'arquivos'), copias = path.join(pasta, 'copias');
const env = nome => ({ PATH: process.env.PATH, SITE_URL: 'https://raio-xpredial.com.br', SEGREDO_SITE: 'x'.repeat(40), DB_HOST, DB_PORT, DB_USER, DB_SENHA, DB_NAME: nome, PASTA_ARQUIVOS: pasta, ADMIN_EMAIL: 'dona@exemplo.com', ADMIN_SENHA: 'Varanda90417' });
let saida = '';
function ligar(porta) {
  const p = spawn(process.execPath, ['servidor/index.mjs'], { cwd: raiz, env: { ...env('raiox_teste_cop'), PORT: String(porta) } });
  for (const s of [p.stdout, p.stderr]) s.on('data', d => { saida += d; });
  return p;
}
const espera = ms => new Promise(r => setTimeout(r, ms));
async function ate(fn, ms = 15000) { const f = Date.now() + ms; while (Date.now() < f) { if (await fn()) return; await espera(150); } throw new Error('demorou demais\n' + saida); }
let c = {};
async function pedir(m, u, b, quem = 'dona') {
  const r = await fetch(SITE + u, { method: m, headers: { 'X-Forwarded-For': '203.0.113.' + (quem === 'dona' ? 1 : 2), ...(b ? { 'Content-Type': 'application/json' } : {}), ...(c[quem] ? { Cookie: c[quem] } : {}) }, body: b && JSON.stringify(b) });
  const k = r.headers.get('set-cookie'); if (k) c[quem] = k.split(';')[0];
  const corpo = Buffer.from(await r.arrayBuffer()); let j = {}; try { j = JSON.parse(corpo); } catch { /* arquivo */ }
  return { st: r.status, j, corpo, cab: r.headers };
}
let ok = 0, ruins = 0;
async function teste(nome, fn) { try { await fn(); ok++; console.log('✓', nome); } catch (e) { ruins++; console.log('✗', nome, '\n ', e.stack.split('\n').slice(0, 6).join('\n  ')); } }

/* Dois processos ao mesmo tempo, como na hospedagem. */
const A = ligar(PORTA); await ate(() => /no ar na porta/.test(saida)); const B = ligar(PORTA + 1);
assert.equal((await pedir('POST', '/api/entrar', { perfil: 'admin', email: 'dona@exemplo.com', senha: 'Varanda90417' })).st, 200);
const cli = (await pedir('POST', '/api/admin/clientes', { tipo: 'Administradora', nome: 'Administradora Ç "1"', resp: 'R', email: 'adm@exemplo.com', senha: 'Corredor5582' })).j.id;
const pr = (await pedir('POST', '/api/predios', { cliente: cli, predio: { nome: 'Prédio Ação', sistemas: [{ id: 's1', cat: 'elev', nome: 'Elevadores 😀', qtd: 2 }], plano: [{ id: 'p1', sis: 's1', ativ: "Verificar 'x' \\ \n linha", freq: 7, resp: 'Zelador' }], os: [{ id: 'o1', num: 'OS-0001', titulo: 'Bomba', status: 'Aberta' }] }, torres: [{ id: 't1', nome: 'A', unid: 90, pav: 10 }] })).j;
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(700, 7)]);
await pedir('POST', '/api/arquivos', { predio: pr.id, dados: 'data:image/png;base64,' + png.toString('base64') });
const mes = (await todas("SELECT DATE_FORMAT(criado_em,'%Y-%m') AS m FROM arquivos"))[0].m;
await todas("INSERT INTO usuarios (id, perfil, funcao, cliente_id, predio_id, nome, senha, duas_etapas, criado_em) VALUES ('seg1','sindico','sindico',?,?,'Ana','s2$SENHASECRETA$x','SEGREDO2FA',NOW())", [cli, pr.id]);
const nomes = () => { try { return readdirSync(copias); } catch { return []; } };
const senha = 'Varanda90417';

await teste('a cópia do dia sai sozinha, uma só com dois processos, fechada para outros usuários do servidor', async () => {
  await ate(() => nomes().some(x => x.endsWith('.gz'))); await espera(3500);
  assert.deepEqual(nomes().length, 1); assert.equal((saida.match(/feita e conferida/g) ?? []).length, 1);
  assert.equal(statSync(path.join(copias, nomes()[0])).mode & 0o777, 0o600); assert.equal(statSync(copias).mode & 0o777, 0o700);
});
const parar = p => new Promise(r => { p.on('exit', r); p.kill('SIGTERM'); });
await parar(A); await parar(B);
/* A cópia dos primeiros segundos pode ter saído antes dos dados: refaz com tudo cadastrado, e uma velha para ser apagada. */
renameSync(path.join(copias, nomes()[0]), path.join(copias, '2020-01-01.jsonl.gz'));
saida = ''; const D = ligar(PORTA); await ate(() => /feita e conferida/.test(saida)); await espera(300);
const hoje = nomes().find(x => !x.startsWith('2020')).replace('.jsonl.gz', '');

await teste('a cópia com mais de 30 dias é apagada depois que a nova fica pronta', async () => { assert.deepEqual(nomes(), [hoje + '.jsonl.gz']); });
await teste('baixar pede a senha, vale só para quem pediu e não leva senha nem segredo', async () => {
  assert.equal((await pedir('POST', '/api/admin/copias/baixar', { tipo: 'dados', qual: hoje, senha: 'errada' })).st, 403);
  const { url } = (await pedir('POST', '/api/admin/copias/baixar', { tipo: 'dados', qual: hoje, senha })).j, r = await pedir('GET', '/' + url);
  assert.equal(r.st, 200); assert.match(r.cab.get('content-disposition'), /raio-x-dados-/);
  const t = gunzipSync(r.corpo).toString(); assert.match(t, /Prédio Ação/); assert.match(t, /Elevadores 😀/); assert.doesNotMatch(t, /SENHASECRETA|SEGREDO2FA|s2\$|203\.0\.113/);
  assert.match(gunzipSync(await import('node:fs').then(f => f.readFileSync(path.join(copias, hoje + '.jsonl.gz')))).toString(), /SENHASECRETA/);
  for (const u of [url.replace(/selo=\w{4}/, 'selo=0000'), url.replace(/ate=\d/, 'ate=9'), url.replace('dados', 'fotos'), url.split('?')[0]]) assert.equal((await pedir('GET', '/' + u)).st, 403, u);
  assert.equal((await pedir('GET', '/' + url, undefined, 'ninguem')).st, 401);
  for (const qual of ['../../.segredo', '..', '', '2020-01-01']) { const x = await pedir('POST', '/api/admin/copias/baixar', { tipo: 'dados', qual, senha }); if (x.st === 200) assert.equal((await pedir('GET', '/' + x.j.url)).st, 404); else assert.equal(x.st, 400); }
});
await teste('só a administração geral chega às cópias', async () => {
  assert.equal((await pedir('POST', '/api/entrar', { perfil: 'adm', email: 'adm@exemplo.com', senha: 'Corredor5582' }, 'adm')).st, 200);
  const { url } = (await pedir('POST', '/api/admin/copias/baixar', { tipo: 'dados', qual: hoje, senha })).j;
  for (const u of ['/api/admin/copias', `/api/admin/copias/${hoje}/predios`, '/' + url]) { assert.equal((await pedir('GET', u, undefined, 'adm')).st, 403, u); assert.equal((await pedir('GET', u, undefined, 'x')).st, 401, u); }
  for (const u of ['baixar', 'devolver']) { assert.equal((await pedir('POST', '/api/admin/copias/' + u, { senha: 'Corredor5582', nome: hoje, predio: pr.id }, 'adm')).st, 403); assert.equal((await pedir('POST', '/api/admin/copias/' + u, {}, 'x')).st, 401); }
});
await teste('o pacote de fotos do mês abre no tar e a foto sai igual', async () => {
  const { url } = (await pedir('POST', '/api/admin/copias/baixar', { tipo: 'fotos', qual: mes, senha })).j, r = await pedir('GET', '/' + url); assert.equal(r.st, 200);
  const f = path.join(base, 'f.tar'); writeFileSync(f, r.corpo);
  const l = execFileSync('tar', ['tf', f]).toString().trim().split('\n'); assert.equal(l.length, 1); assert.match(l[0], /^Predio Acao\/.*\.png$/);
  assert.deepEqual(execFileSync('tar', ['xOf', f, l[0]]), png);
});
await teste('devolver um prédio traz de volta o que foi apagado, guarda o estado de antes e não mexe nos acessos', async () => {
  const antes = (await todas('SELECT dados FROM predios WHERE id = ?', [pr.id]))[0].dados;
  await todas(`UPDATE predios SET dados = '{"nome":"Vazio","os":[]}', nome = 'Vazio' WHERE id = ?`, [pr.id]);
  const l = (await pedir('GET', `/api/admin/copias/${hoje}/predios`)).j; assert.deepEqual(l, [{ id: pr.id, nome: 'Prédio Ação' }]);
  assert.equal((await pedir('POST', '/api/admin/copias/devolver', { nome: hoje, predio: pr.id, senha: 'x' })).st, 403);
  const r = await pedir('POST', '/api/admin/copias/devolver', { nome: hoje, predio: pr.id, senha }); assert.equal(r.st, 200, r.j.erro);
  const [x] = await todas('SELECT dados, nome, versao FROM predios WHERE id = ?', [pr.id]); assert.equal(x.dados, antes); assert.equal(x.nome, 'Prédio Ação'); assert.ok(x.versao > pr._v);
  const g = nomes().find(n => n.includes('-antes-')); assert.ok(g); assert.match(gunzipSync(await import('node:fs').then(f => f.readFileSync(path.join(copias, g)))).toString(), /"nome":"Vazio"/);
  assert.equal((await todas("SELECT COUNT(*) AS n FROM usuarios WHERE id = 'seg1'"))[0].n, 1);
});
await teste('cópia cortada no meio é recusada e não muda nada', async () => {
  const f = path.join(copias, '2026-01-02.jsonl.gz'); copyFileSync(path.join(copias, hoje + '.jsonl.gz'), f); truncateSync(f, statSync(f).size - 60); utimesSync(f, new Date(), new Date());
  assert.equal((await pedir('POST', '/api/admin/copias/devolver', { nome: '2026-01-02', predio: pr.id, senha })).st, 409);
  assert.ok((await pedir('GET', '/api/estado')).st === 200);
});
await teste('banco perdido: a cópia recria tudo igual em um banco vazio e se recusa a passar por cima de dados', async () => {
  const usar = nome => execFileSync(process.execPath, ['servidor/devolver-copia.mjs', path.join(copias, hoje + '.jsonl.gz')], { cwd: raiz, env: env(nome), stdio: 'pipe' }).toString();
  assert.throws(() => usar('raiox_teste_cop'), e => /já tem dados/.test(e.stderr));
  usar('raiox_teste_cop2');
  for (const t of ['clientes', 'torres', 'usuarios', 'arquivos', 'pedidos']) assert.deepEqual(await todas(`SELECT * FROM raiox_teste_cop2.${t}`), await todas(`SELECT * FROM raiox_teste_cop.${t}`), t);
  assert.equal((await todas('SELECT dados FROM raiox_teste_cop2.predios'))[0].dados, (await todas('SELECT dados FROM raiox_teste_cop.predios'))[0].dados);
  assert.throws(() => usar('raiox_teste_cop2'));
});
await teste('nenhuma falha interna apareceu', async () => { assert.doesNotMatch(saida, /falha |NÃO FEITA|SENHASECRETA/, saida); });
await parar(D); await db.end();
console.log(`\n${ok} passaram, ${ruins} falharam`); process.exit(ruins ? 1 : 0);
