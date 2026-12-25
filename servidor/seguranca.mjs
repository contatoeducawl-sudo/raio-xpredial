/* Senhas, sessões, limites de tentativas e validação de dados. */
import { createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { agora, pool, uma } from './banco.mjs';
import { config, cookieSeguro } from './config.mjs';

const scryptP = promisify(scrypt);
export class Recusa extends Error { constructor(mensagem, status = 400, extra = {}) { super(mensagem); this.status = status; this.extra = extra; } }

export const novoId = () => randomBytes(12).toString('hex');
export const codigoPredio = () => Array.from({ length: 8 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[randomInt(31)]).join('');
export const txt = (v, n = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
export const digitos = v => String(v ?? '').replace(/\D/g, '');
export const idOk = v => typeof v === 'string' && /^[\w-]{1,32}$/.test(v);

/* ---------- senhas ---------- */
export async function embaralharSenha(s) {
  const sal = randomBytes(16);
  return `s1$${sal.toString('base64')}$${(await scryptP(String(s), sal, 32, { N: 16384, r: 8, p: 1 })).toString('base64')}`;
}
const FALSA = 's1$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(32).toString('base64');
export async function conferirSenha(s, guardada) {
  const [, sal, h] = String(guardada || FALSA).split('$');
  const a = Buffer.from(h, 'base64'), b = await scryptP(String(s ?? '').slice(0, 200), Buffer.from(sal, 'base64'), 32, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(a, b) && !!guardada;
}
export function exigirSenha(s) {
  s = String(s ?? '');
  if (s.length < 8 || s.length > 200 || !/[A-Za-z]/.test(s) || !/\d/.test(s)) throw new Recusa('A senha precisa ter 8 caracteres ou mais, com letras e números.');
  return s;
}

/* ---------- sessão (cookie que o JavaScript da página não consegue ler) ---------- */
const DIAS = 30, COOKIE = cookieSeguro ? '__Host-rx' : 'rx';
const resumoToken = t => createHash('sha256').update(t).digest('hex');
const biscoito = (v, s) => `${COOKIE}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${s}${cookieSeguro ? '; Secure' : ''}`;
export async function abrirSessao(usuarioId, res) {
  const t = randomBytes(32).toString('base64url');
  await pool.query('INSERT INTO sessoes (token, usuario_id, criada_em, expira_em) VALUES (?,?,?,?)', [resumoToken(t), usuarioId, agora(), agora(DIAS * 864e5)]);
  await pool.query('DELETE FROM sessoes WHERE expira_em < ?', [agora()]);
  res.setHeader('Set-Cookie', biscoito(t, DIAS * 86400));
}
const tokenDe = req => (String(req.headers.cookie ?? '').split(/;\s*/).find(x => x.startsWith(COOKIE + '=')) ?? '').slice(COOKIE.length + 1);
export async function lerSessao(req) {
  const t = tokenDe(req);
  if (!t) return null;
  return uma(`SELECT u.* FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id LEFT JOIN predios p ON p.id = u.predio_id LEFT JOIN clientes c ON c.id = u.cliente_id
    WHERE s.token = ? AND s.expira_em > ? AND u.removido_em IS NULL AND p.removido_em IS NULL AND c.removido_em IS NULL`, [resumoToken(t), agora()]);
}
export async function fecharSessao(req, res) {
  const t = tokenDe(req);
  if (t) await pool.query('DELETE FROM sessoes WHERE token = ?', [resumoToken(t)]);
  res.setHeader('Set-Cookie', biscoito('', 0));
}

/* ---------- limite de tentativas ---------- */
const tentativas = new Map();
export function limitar(chave, max, minutos) {
  const t = Date.now(), v = tentativas.get(chave);
  if (tentativas.size > 20000) for (const [k, x] of tentativas) if (x.ate < t) tentativas.delete(k);
  if (!v || v.ate < t) { tentativas.set(chave, { n: 1, ate: t + minutos * 6e4 }); return; }
  if (++v.n > max) throw new Recusa('Muitas tentativas. Espere alguns minutos e tente de novo.', 429);
}
export const zerarLimite = chave => tentativas.delete(chave);
export const ipDe = req => String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim() || req.socket.remoteAddress || '';

/* ---------- CPF e CNPJ: confere, repassa à central e nunca grava ---------- */
export function documentoOk(v) {
  const d = digitos(v);
  if (/^(\d)\1+$/.test(d) || ![11, 14].includes(d.length)) return false;
  for (let t = d.length - 2; t < d.length; t++) {
    let s = 0, p = d.length === 11 ? t + 1 : t - 7;
    for (let i = 0; i < t; i++) { s += d[i] * p--; if (p < 2 && d.length === 14) p = 9; }
    if ((s * 10) % 11 % 10 !== Number(d[t])) return false;
  }
  return true;
}
export const resumoDocumento = v => createHmac('sha256', config.segredoSite).update('doc:' + digitos(v)).digest('hex');
export const emailOk = v => /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(v) && v.length <= 200;
