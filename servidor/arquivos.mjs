/* Fotos e documentos: guardados fora da pasta do site, entregues só a quem pode ver o prédio. */
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.mjs';
import { agora, linhas, pool, uma } from './banco.mjs';
import { novoId, Recusa } from './seguranca.mjs';

const TIPOS = {
  'image/jpeg': b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': b => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP',
  'image/gif': b => /^GIF8[79]a/.test(b.subarray(0, 6).toString('latin1')),
  'application/pdf': b => b.subarray(0, 5).toString() === '%PDF-'
};
const caminho = id => path.join(config.arquivos, id.slice(0, 2), id);
export const prepararPasta = async () => { await mkdir(config.arquivos, { recursive: true, mode: 0o700 }); await chmod(config.arquivos, 0o700).catch(() => {}); };
/* Limite por prédio: ninguém consegue encher o disco do servidor. */
const LIMITE_PREDIO = 5e9;

export async function guardarArquivo(u, clienteId, predioId, dados) {
  const m = /^data:([\w/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(dados ?? ''));
  const b = m && Buffer.from(m[2], 'base64');
  if (!m || !TIPOS[m[1]]?.(b)) throw new Recusa('Envie uma foto (JPG, PNG, WebP ou GIF) ou um PDF.');
  if (b.length > 6e6) throw new Recusa('Arquivo muito grande (máximo 6 MB).', 413);
  if (predioId && Number((await uma('SELECT COALESCE(SUM(tamanho), 0) AS n FROM arquivos WHERE predio_id = ?', [predioId])).n) + b.length > LIMITE_PREDIO) throw new Recusa('Este prédio chegou ao limite de fotos e documentos. Fale com a equipe.', 413);
  const id = novoId() + novoId().slice(0, 8);
  await mkdir(path.dirname(caminho(id)), { recursive: true, mode: 0o700 });
  await writeFile(caminho(id), b, { mode: 0o600 });
  await pool.query('INSERT INTO arquivos (id, cliente_id, predio_id, tipo, tamanho, usuario_id, criado_em) VALUES (?,?,?,?,?,?,?)', [id, clienteId, predioId, m[1], b.length, u.id, agora()]);
  return id;
}
export const lerArquivo = a => readFile(caminho(a.id));
/* Fim de contrato: primeiro o arquivo, depois a linha. Se algo falhar no meio, a próxima vez termina. */
export async function apagarArquivos(clienteId) {
  for (const a of await linhas('SELECT id FROM arquivos WHERE cliente_id = ?', [clienteId])) {
    await rm(caminho(a.id), { force: true });
    await pool.query('DELETE FROM arquivos WHERE id = ?', [a.id]);
  }
}
/* Fotos antigas do prédio que nenhum registro usa mais. */
export async function apagarSoltos(predioId, antesDe) {
  const l = await linhas('SELECT id FROM arquivos WHERE predio_id = ? AND criado_em < ?', [predioId, antesDe]);
  if (!l.length) return;
  const usados = new Set((await uma('SELECT dados FROM predios WHERE id = ?', [predioId])).dados.match(/api\/arquivos\/[\w-]+/g)?.map(x => x.slice(13)));
  for (const a of l) if (!usados.has(a.id)) { await rm(caminho(a.id), { force: true }); await pool.query('DELETE FROM arquivos WHERE id = ?', [a.id]); }
}
