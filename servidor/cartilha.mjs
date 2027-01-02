/* Cartilha de configuração: um PDF só para quem tem acesso em dia, o teste grátis incluído.
   O arquivo fica nesta pasta, que o site não publica, e fora do GitHub, que é público: vai só no pacote enviado à Hostinger. Sai com o nome de quem baixou na lateral de cada página. */
import { createHash } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { degrees, PDFDocument, rgb, StandardFonts } from 'pdf-lib';

const ARQUIVO = new URL('./cartilha.pdf', import.meta.url);
access(ARQUIVO).catch(() => console.error('ATENÇÃO: falta servidor/cartilha.pdf neste pacote. A cartilha não vai baixar.'));
/* A letra do PDF só tem os caracteres ocidentais. O que não existe nela sai sem acento ou é retirado. */
const limpo = (s, fonte) => [...String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim()].map(c => {
  for (const x of [c, c.normalize('NFD')[0]]) try { fonte.encodeText(x); return x; } catch { /* tenta o próximo */ }
  return '';
}).join('').slice(0, 90);

export async function cartilhaPara({ id, nome, cortesia = false }) {
  const doc = await PDFDocument.load(await readFile(ARQUIVO)), fonte = await doc.embedFont(StandardFonts.Helvetica);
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
