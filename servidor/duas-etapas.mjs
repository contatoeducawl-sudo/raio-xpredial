/* Verificação em duas etapas: o número de 6 dígitos do aplicativo autenticador (RFC 6238) e os códigos de reserva. */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { pool } from './banco.mjs';
import { config } from './config.mjs';
import { codigoPredio } from './seguranca.mjs';

/* O segredo de cada pessoa fica trancado no banco: quem copiar só o banco não consegue usar. */
const chaveCofre = () => createHmac('sha256', config.segredoSite).update('duas-etapas').digest();
function trancar(b) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', chaveCofre(), iv);
  return Buffer.concat([iv, c.update(b), c.final(), c.getAuthTag()]).toString('base64');
}
function destrancar(t) {
  const b = Buffer.from(t, 'base64'), d = createDecipheriv('aes-256-gcm', chaveCofre(), b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(-16));
  return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]);
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(b) {
  const bits = [...b].map(x => x.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{1,5}/g).map(x => B32[parseInt(x.padEnd(5, '0'), 2)]).join('');
}
export function novoSegredo() {
  const b = randomBytes(20);
  return { guardar: trancar(b), texto: base32(b) };
}

function numeroDoPasso(chave, passo) {
  const m = Buffer.alloc(8);
  m.writeBigUInt64BE(BigInt(passo));
  const h = createHmac('sha1', chave).update(m).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/* Devolve o passo de 30 segundos em que o número vale, ou 0. Aceita um passo de diferença no relógio do celular. */
export function passoDoCodigo(guardado, codigo) {
  const c = Buffer.from(String(codigo ?? '').replace(/\s/g, ''));
  if (c.length !== 6) return 0;
  const chave = destrancar(guardado), atual = Math.floor(Date.now() / 30000);
  let achou = 0;
  for (const p of [atual, atual - 1, atual + 1]) if (timingSafeEqual(Buffer.from(numeroDoPasso(chave, p)), c)) achou = p;
  return achou;
}

const resumo = (uid, c) => createHmac('sha256', config.segredoSite).update(`reserva:${uid}:${String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')}`).digest('hex');
export function codigosReserva(uid) {
  const lista = Array.from({ length: 8 }, () => codigoPredio() + codigoPredio().slice(0, 4)).map(c => c.match(/.{4}/g).join('-'));
  return { lista, guardar: JSON.stringify(lista.map(c => resumo(uid, c))) };
}

/* Cada número do aplicativo e cada código de reserva vale uma vez só. */
export async function conferirSegundaEtapa(u, codigo) {
  const passo = passoDoCodigo(u.duas_etapas, codigo);
  if (passo) {
    const [r] = await pool.query('UPDATE usuarios SET duas_etapas_passo = ? WHERE id = ? AND duas_etapas_passo < ?', [passo, u.id, passo]);
    return r.affectedRows === 1;
  }
  const h = resumo(u.id, codigo), l = JSON.parse(u.duas_etapas_reserva || '[]');
  if (!l.includes(h)) return false;
  const [r] = await pool.query('UPDATE usuarios SET duas_etapas_reserva = ? WHERE id = ? AND duas_etapas_reserva = ?', [JSON.stringify(l.filter(x => x !== h)), u.id, u.duas_etapas_reserva]);
  return r.affectedRows === 1;
}
export const SEM_DUAS_ETAPAS = 'duas_etapas = NULL, duas_etapas_nova = NULL, duas_etapas_reserva = NULL';
