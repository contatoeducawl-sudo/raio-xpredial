/* Cópias de segurança: todo dia o servidor guarda uma cópia do banco inteiro, fora do banco e fora da pasta do site, por 30 dias.
   A administração baixa a cópia, baixa as fotos do mês e devolve um prédio ao estado de um dia anterior.
   Formato: um registro por linha, compactado: {"t":"tabela","l":{...}}. A última linha traz as contagens; sem ela, a cópia não vale. */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { config } from './config.mjs';
import { agora, hoje, linhas, pool, registrar, transacao, uma } from './banco.mjs';
import { lerArquivo } from './arquivos.mjs';
import { lerJson } from './predios.mjs';
import { Recusa } from './seguranca.mjs';

export const DIAS_COPIA = 30;
/* Ordem de volta: quem é citado vem antes de quem cita. As sessões abertas ficam de fora. */
export const TABELAS_COPIA = ['clientes', 'predios', 'torres', 'usuarios', 'pedidos', 'cortesias', 'arquivos', 'registros', 'emails', 'mensagens', 'ajustes'];
const FIM = '#fim';
const pasta = path.join(config.arquivos, 'copias');
const NOME = /^(\d{4}-\d\d-\d\d)(-antes-\d{6})?\.jsonl\.gz$/;
const arquivo = nome => { if (!NOME.test(nome)) throw new Recusa('Cópia não encontrada.', 404); return path.join(pasta, nome); };

async function* despejar(c) {
  const n = {};
  for (const t of TABELAS_COPIA) {
    n[t] = 0;
    /* Poucos por vez: o cadastro de um prédio pode ser grande. */
    const passo = t === 'predios' ? 10 : 1000, chaves = (await linhas(`SHOW KEYS FROM ${t} WHERE Key_name = 'PRIMARY'`, [], c)).map(k => '`' + k.Column_name + '`').join(', ');
    for (let i = 0; ; i += passo) {
      const l = await linhas(`SELECT * FROM ${t} ORDER BY ${chaves} LIMIT ? OFFSET ?`, [passo, i], c);
      for (const x of l) { n[t]++; yield JSON.stringify({ t, l: x }) + '\n'; }
      if (l.length < passo) break;
    }
  }
  yield JSON.stringify({ t: FIM, em: agora(), n }) + '\n';
}
export async function* lerCopia(caminho) {
  const fonte = createReadStream(caminho), gz = createGunzip(); fonte.on('error', e => gz.destroy(e)); fonte.pipe(gz);
  for await (const l of createInterface({ input: gz, crlfDelay: Infinity })) if (l) yield JSON.parse(l);
}
/* Lê a cópia inteira de volta e confere as contagens. */
export async function conferirCopia(caminho) {
  const n = {}; let fim = null;
  for await (const x of lerCopia(caminho)) { if (fim) throw new Error('linha depois do fim'); if (x.t === FIM) fim = x; else n[x.t] = (n[x.t] ?? 0) + 1; }
  if (!fim || TABELAS_COPIA.some(t => (n[t] ?? 0) !== fim.n[t])) throw new Error('cópia incompleta');
  return fim;
}
async function gravar(nome) {
  await mkdir(pasta, { recursive: true, mode: 0o700 }); await chmod(pasta, 0o700).catch(() => {});
  const destino = arquivo(nome), novo = `${destino}.${process.pid}.novo`, c = await pool.getConnection();
  try {
    /* Fotografia única do banco: o que mudar durante a cópia não a deixa pela metade. */
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'); await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
    await pipeline(Readable.from(despejar(c)), createGzip(), createWriteStream(novo, { mode: 0o600 }));
    await c.query('COMMIT');
    await conferirCopia(novo); await rename(novo, destino);
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); await rm(novo, { force: true }); throw e; } finally { c.release(); }
  return nome;
}
export async function listarCopias() {
  const l = [];
  for (const nome of await readdir(pasta).catch(() => [])) { const m = NOME.exec(nome); if (m) { const s = await stat(path.join(pasta, nome)).catch(() => null); if (s) l.push({ nome, dia: m[1], antes: !!m[2], em: s.mtime.toISOString(), tamanho: s.size }); } }
  return l.sort((a, b) => b.em.localeCompare(a.em));
}
/* De hora em hora: faz a do dia, se ainda não houver, e apaga as que passaram do prazo. A trava fica no banco porque a hospedagem liga mais de um processo. */
export async function rotinaDeCopias() {
  const con = await pool.getConnection(), trava = 'raiox-copia:' + createHash('sha256').update(config.banco.database).digest('hex').slice(0, 20);
  let presa = false;
  try {
    presa = (await uma('SELECT GET_LOCK(?, 0) AS ok', [trava], con)).ok === 1;
    if (!presa) return;
    const nome = hoje() + '.jsonl.gz', l = await listarCopias();
    if (!l.some(x => x.nome === nome)) { await gravar(nome); console.log('Cópia de segurança do dia: feita e conferida.'); }
    /* Só apaga as antigas depois que a de hoje está pronta. */
    for (const x of l) if (x.dia < hoje(-DIAS_COPIA)) await rm(arquivo(x.nome), { force: true });
    for (const f of await readdir(pasta)) if (f.endsWith('.novo') && Date.now() - (await stat(path.join(pasta, f))).mtimeMs > 864e5) await rm(path.join(pasta, f), { force: true });
  } finally { if (presa) await con.query('SELECT RELEASE_LOCK(?)', [trava]).then(() => con.release(), () => con.destroy()); else con.release(); }
}

/* ---------- baixar ---------- */
/* A cópia que sai do servidor vai sem senhas, sem os segredos da verificação em duas etapas e sem endereços de internet. */
const SEGREDOS = { usuarios: { senha: '', duas_etapas: null, duas_etapas_nova: null, duas_etapas_reserva: null, duas_etapas_passo: 0 }, registros: { ip: null } };
export async function paraBaixar(nome) {
  const caminho = arquivo(nome); if (!await stat(caminho).catch(() => null)) throw new Recusa('Cópia não encontrada.', 404);
  await conferirCopia(caminho).catch(() => { throw new Recusa('Esta cópia está danificada. Escolha outra.', 409); });
  return Readable.from((async function* () { for await (const x of lerCopia(caminho)) { if (SEGREDOS[x.t]) Object.assign(x.l, SEGREDOS[x.t]); yield JSON.stringify(x) + '\n'; } })()).pipe(createGzip());
}
export const mesesDeFotos = () => linhas("SELECT DATE_FORMAT(criado_em, '%Y-%m') AS mes, COUNT(*) AS n, CAST(SUM(tamanho) AS DOUBLE) AS tamanho FROM arquivos GROUP BY mes ORDER BY mes DESC");
/* Pacote .tar, que qualquer computador abre. Nome dentro do pacote: prédio/data-código.jpg */
function cabecalhoTar(nome, tamanho, em) {
  const b = Buffer.alloc(512), oct = (v, i, n) => b.write(Math.trunc(v).toString(8).padStart(n - 1, '0'), i, 'latin1');
  b.write(nome.slice(0, 99), 0, 'latin1'); oct(0o600, 100, 8); oct(0, 108, 8); oct(0, 116, 8); oct(tamanho, 124, 12); oct(em, 136, 12); b.write('        ', 148, 'latin1'); b.write('0', 156); b.write('ustar\x0000', 257, 'latin1');
  b.write(b.reduce((a, x) => a + x, 0).toString(8).padStart(6, '0') + '\0 ', 148, 'latin1');
  return b;
}
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf' };
export async function fotosDoMes(mes) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new Recusa('Escolha o mês.');
  const l = await linhas("SELECT a.id, a.tipo, a.criado_em, p.nome FROM arquivos a LEFT JOIN predios p ON p.id = a.predio_id WHERE a.criado_em >= ? AND a.criado_em < DATE_ADD(?, INTERVAL 1 MONTH) ORDER BY a.criado_em", [mes + '-01', mes + '-01']);
  if (!l.length) throw new Recusa('Não há fotos nem documentos neste mês.', 404);
  return Readable.from((async function* () {
    for (const a of l) {
      const b = await lerArquivo(a).catch(() => null); if (!b) continue;
      const dono = (a.nome ?? 'Logos').normalize('NFD').replace(/[^\w -]/g, '').trim().slice(0, 40) || 'Predio';
      yield cabecalhoTar(`${dono}/${a.criado_em.slice(0, 10)}-${a.id}.${EXT[a.tipo] ?? 'bin'}`, b.length, Date.parse(a.criado_em.replace(' ', 'T') + 'Z') / 1000); yield b;
      if (b.length % 512) yield Buffer.alloc(512 - b.length % 512);
    }
    yield Buffer.alloc(1024);
  })(), { objectMode: false });
}

/* ---------- devolver ---------- */
export async function prediosDaCopia(nome) {
  const caminho = arquivo(nome), hojeTem = new Set((await linhas('SELECT id FROM predios WHERE removido_em IS NULL')).map(p => p.id)), l = [];
  try { for await (const x of lerCopia(caminho)) { if (x.t === 'predios' && hojeTem.has(x.l.id)) l.push({ id: x.l.id, nome: x.l.nome }); if (x.t === 'torres') break; } } catch { throw new Recusa('Cópia não encontrada ou danificada.', 404); }
  return l;
}
/* Devolve só o cadastro e os registros do prédio. Torres, cobrança, contrato e acessos não mudam. Antes, guarda uma cópia de como está agora. */
export async function devolverPredio(u, nome, predioId) {
  const caminho = arquivo(nome); if (!await stat(caminho).catch(() => null)) throw new Recusa('Cópia não encontrada.', 404);
  await conferirCopia(caminho).catch(() => { throw new Recusa('Esta cópia está danificada. Escolha outra.', 409); });
  let p = null; for await (const x of lerCopia(caminho)) if (x.t === 'predios' && x.l.id === predioId) p = x.l;
  if (!p || !lerJson(p.dados)) throw new Recusa('Este prédio não está nesta cópia.', 404);
  await gravar(`${hoje()}-antes-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.jsonl.gz`);
  await transacao(async c => {
    const [r] = await c.query('UPDATE predios SET dados = ?, nome = ?, versao = versao + 1 WHERE id = ? AND removido_em IS NULL', [p.dados, p.nome, predioId]);
    if (!r.affectedRows) throw new Recusa('Prédio não encontrado.', 404);
    await registrar(u, `Prédio devolvido à cópia de ${NOME.exec(nome)[1].split('-').reverse().join('/')}`, predioId, c);
  });
}

/* Banco perdido: "npm run devolver-copia -- arquivo". Só aceita banco vazio, para nunca passar por cima de dados. */
export async function devolverTudo(caminho) {
  const fim = await conferirCopia(caminho);
  for (const t of ['clientes', 'predios', 'pedidos']) if (await uma(`SELECT 1 AS s FROM ${t} LIMIT 1`)) throw new Error('O banco já tem dados. Use um banco vazio.');
  await transacao(async c => {
    /* O primeiro acesso criado ao ligar o servidor dá lugar ao que está na cópia. */
    for (const t of ['sessoes', 'usuarios', 'registros', 'ajustes', 'emails', 'mensagens']) await c.query(`DELETE FROM ${t}`);
    for await (const x of lerCopia(caminho)) if (TABELAS_COPIA.includes(x.t)) await c.query(`INSERT INTO ${x.t} SET ?`, [x.l]);
  });
  return fim;
}
