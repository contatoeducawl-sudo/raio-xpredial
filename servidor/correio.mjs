/* E-mails automáticos. Sem as variáveis EMAIL_*, nada é enviado. Cada aviso (chave) sai uma vez só por cliente. */
import { config } from './config.mjs';
import { agora, pool, uma } from './banco.mjs';

const c = config.correio;
export const ligado = () => !!(c.host && c.de);
let carteiro;
const abrir = async () => carteiro ??= (await import('nodemailer')).default.createTransport({ host: c.host, port: c.porta, secure: c.porta === 465, requireTLS: c.porta === 587,
  auth: c.usuario ? { user: c.usuario, pass: c.senha } : undefined, connectionTimeout: 15e3, greetingTimeout: 15e3, socketTimeout: 30e3 });

export const enviadoEm = async (clienteId, chave) => (await uma('SELECT enviado_em FROM emails WHERE cliente_id = ? AND chave = ?', [clienteId, chave]))?.enviado_em ?? null;
/* Responde true só quando este aviso já foi aceito pelo servidor de e-mail, agora ou antes. */
export async function avisar(clienteId, chave, para, assunto, texto, anexos = []) {
  if (!ligado() || !para) return false;
  if (await enviadoEm(clienteId, chave)) return true;
  try { await (await abrir()).sendMail({ from: { name: 'Raio-X Predial', address: c.de }, to: { name: '', address: para }, subject: assunto, text: `${texto}\n\nRaio-X Predial\n${config.site}`, ...(anexos.length ? { attachments: anexos } : {}) }); }
  catch (e) { console.error('e-mail não enviado', chave, e.code ?? e.message); return false; }
  await pool.query('INSERT IGNORE INTO emails (cliente_id, chave, enviado_em) VALUES (?,?,?)', [clienteId, chave, agora()]);
  return true;
}
