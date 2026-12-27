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
/* Celular com DDD, sem o 55. Sem ele, uma compra paga em boleto não pode ser devolvida. Devolve '' se não for celular. */
export const celular = v => /^(?:55)?([1-9]\d9\d{8})$/.exec(digitos(v))?.[1] ?? '';
export const idOk = v => typeof v === 'string' && /^[\w-]{1,32}$/.test(v);

/* ---------- senhas ---------- */
/* s2 é o custo atual. s1 é o antigo: continua valendo e passa para s2 quando a pessoa entra. */
const CUSTO = { s1: { N: 16384, r: 8, p: 1 }, s2: { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 } };
export async function embaralharSenha(s) {
  const sal = randomBytes(16), h = await scryptP(String(s), sal, 32, CUSTO.s2);
  return ['s2', sal.toString('base64'), h.toString('base64')].join('$');
}
export const senhaAntiga = guardada => !String(guardada).startsWith('s2$');
const FALSA = ['s2', Buffer.alloc(16).toString('base64'), Buffer.alloc(32).toString('base64')].join('$');
export async function conferirSenha(s, guardada) {
  const [v, sal, h] = String(guardada || FALSA).split('$');
  const a = Buffer.from(h, 'base64'), b = await scryptP(String(s ?? '').slice(0, 200), Buffer.from(sal, 'base64'), 32, CUSTO[v]);
  return timingSafeEqual(a, b) && !!guardada;
}
/* As senhas que todo programa de invasão tenta primeiro: palavras óbvias seguidas de números. */
const OBVIAS = 'senha|password|pass|administradora|administrador|admin|mudar|trocar|teste|acesso|sistema|brasil|condominio|predial|predio|raiox|subsindico|sindico|zelador|porteiro|portaria|qwerty|asdf|abcdef|abcd|abc';
const OBVIA = new RegExp('^(' + OBVIAS + ')+[0-9]*$');
export function exigirSenha(s, minimo = 8) {
  s = String(s ?? '');
  if (s.length < minimo || s.length > 200 || !/[A-Za-z]/.test(s) || !/\d/.test(s)) throw new Recusa(`A senha precisa ter ${minimo} caracteres ou mais, com letras e números.`);
  const simples = s.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
  if (OBVIA.test(simples) || new Set(simples).size < 5) throw new Recusa('Essa senha é muito fácil de adivinhar. Escolha outra.');
  return s;
}
/* Quem vê vários prédios precisa de uma senha maior. */
export const minimoDe = perfil => (['admin', 'adm'].includes(perfil) ? 10 : 8);

/* ---------- sessão (cookie que o JavaScript da página não consegue ler) ---------- */
const DIAS = 30, COOKIE = cookieSeguro ? '__Host-rx' : 'rx';
const resumoToken = t => createHash('sha256').update(t).digest('hex');
const biscoito = (v, s) => `${COOKIE}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${s}${cookieSeguro ? '; Secure' : ''}`;
export async function abrirSessao(usuarioId, res) {
  const t = randomBytes(32).toString('base64url');
  await pool.query('INSERT INTO sessoes (token, usuario_id, criada_em, vista_em, expira_em) VALUES (?,?,?,?,?)', [resumoToken(t), usuarioId, agora(), agora(), agora(DIAS * 864e5)]);
  await pool.query('DELETE FROM sessoes WHERE expira_em < ?', [agora()]);
  res.setHeader('Set-Cookie', biscoito(t, DIAS * 86400));
}
/* Sem uso por este tempo (em horas), a pessoa entra de novo. Quanto mais o perfil enxerga, menor o prazo. */
const PARADA = { admin: 12, adm: 7 * 24, sindico: 14 * 24, zelador: 30 * 24 };
const tokenDe = req => (String(req.headers.cookie ?? '').split(/;\s*/).find(x => x.startsWith(COOKIE + '=')) ?? '').slice(COOKIE.length + 1);
export async function lerSessao(req) {
  const t = tokenDe(req);
  if (!t) return null;
  const u = await uma(`SELECT u.*, COALESCE(s.vista_em, s.criada_em) AS vista_em FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id LEFT JOIN predios p ON p.id = u.predio_id LEFT JOIN clientes c ON c.id = u.cliente_id
    WHERE s.token = ? AND s.expira_em > ? AND u.removido_em IS NULL AND p.removido_em IS NULL AND c.removido_em IS NULL`, [resumoToken(t), agora()]);
  if (!u) return null;
  if (u.vista_em < agora(-(PARADA[u.perfil] ?? 12) * 36e5)) { await pool.query('DELETE FROM sessoes WHERE token = ?', [resumoToken(t)]); return null; }
  if (u.vista_em < agora(-3e5)) await pool.query('UPDATE sessoes SET vista_em = ? WHERE token = ?', [agora(), resumoToken(t)]);
  return u;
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
/* Só vale o endereço que os servidores da hospedagem acrescentaram: o resto da lista o visitante pode inventar. */
export function ipDe(req) {
  const l = String(req.headers['x-forwarded-for'] ?? '').split(',').map(x => x.trim()).filter(Boolean);
  return ((config.proxies && l[Math.max(0, l.length - config.proxies)]) || req.socket.remoteAddress || '').slice(0, 45);
}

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
