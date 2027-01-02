/* Cartilha de configuração: só para quem tem acesso em dia, o teste grátis incluído. Lê-se no painel; o PDF sai com o nome de quem baixou na lateral.
   O conteúdo não fica no GitHub, que é público. Ele é guardado na pasta de arquivos do servidor e chega por POST /api/cartilha-arquivo,
   que só aceita o arquivo exato cuja impressão digital está em servidor/cartilha.sha256. Depois de guardado, o envio se fecha. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { degrees, PDFDocument, rgb, StandardFonts } from 'pdf-lib';

const SOMA = readFileSync(new URL('./cartilha.sha256', import.meta.url), 'utf8').trim(), MAX = 12e6;
const somaDe = b => createHash('sha256').update(b).digest('hex');
let pasta = '', guardada = null, recebendo = false;
export const usarPasta = p => { pasta = path.join(p, 'cartilha'); };
const abrir = b => { const c = JSON.parse(gunzipSync(b)); return { html: c.html, pdf: Buffer.from(c.pdf, 'base64'), img: new Map(Object.entries(c.img).map(([k, v]) => [k, Buffer.from(v, 'base64')])) }; };
/* O conteúdo, ou null se ainda não chegou a este servidor. */
export async function conteudo() {
  if (!guardada) { const b = await readFile(path.join(pasta, SOMA + '.gz')).catch(() => null); if (b && somaDe(b) === SOMA) guardada = abrir(b); }
  return guardada;
}
/* Devolve o código HTTP da resposta. Para de ler assim que passa do limite. */
export async function receber(req) {
  if (await conteudo()) return 409;
  if (!(Number(req.headers['content-length']) <= MAX)) return 413;
  if (recebendo) return 429;
  recebendo = true;
  try {
    const l = []; let n = 0;
    for await (const x of req) { if ((n += x.length) > MAX) return 413; l.push(x); }
    const b = Buffer.concat(l); if (somaDe(b) !== SOMA) return 403;
    await mkdir(pasta, { recursive: true, mode: 0o700 });
    const f = path.join(pasta, SOMA + '.gz'); await writeFile(f + '.novo', b, { mode: 0o600 }); await rename(f + '.novo', f);
    guardada = abrir(b); return 200;
  } finally { recebendo = false; }
}

/* A letra do PDF só tem os caracteres ocidentais. O que não existe nela sai sem acento ou é retirado. */
const limpo = (s, fonte) => [...String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim()].map(c => {
  for (const x of [c, c.normalize('NFD')[0]]) try { fonte.encodeText(x); return x; } catch { /* tenta o próximo */ }
  return '';
}).join('').slice(0, 90);

export async function cartilhaPara({ id, nome, cortesia = false }) {
  const doc = await PDFDocument.load((await conteudo()).pdf), fonte = await doc.embedFont(StandardFonts.Helvetica);
  const copia = createHash('sha256').update(`cartilha:${id}`).digest('hex').slice(0, 8).toUpperCase();
  const data = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }), quem = limpo(nome, fonte) || 'assinante';
  const linha = `${cortesia ? 'Cortesia para' : 'Exemplar de'} ${quem} · cópia ${copia} · ${data} · ${cortesia ? 'material protegido' : 'uso pessoal'}, reprodução proibida (Lei 9.610/1998)`;
  const t = 7.5, larg = fonte.widthOfTextAtSize(linha, t);
  doc.getPages().forEach((p, i) => {
    const { width, height } = p.getSize();
    /* A capa é escura embaixo, sob a foto: letra branca ali. As outras folhas são brancas: letra preta. */
    p.drawText(linha, { x: width - 16, y: i ? (height - larg) / 2 : 24, size: t, font: fonte, rotate: degrees(90), color: i ? rgb(0, 0, 0) : rgb(1, 1, 1) });
  });
  return Buffer.from(await doc.save());
}
