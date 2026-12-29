/* E-mails automáticos. Sem as variáveis EMAIL_*, nada é enviado. Cada aviso (chave) sai uma vez só por cliente. */
import { createHash } from 'node:crypto';
import { config } from './config.mjs';
import { agora, pool, uma } from './banco.mjs';
import { emailOk } from './seguranca.mjs';

const c = config.correio;
export const ligado = () => !!(c.host && c.de);
let carteiro;
const abrir = async () => carteiro ??= (await import('nodemailer')).default.createTransport({ host: c.host, port: c.porta, secure: c.porta === 465, requireTLS: c.porta === 587,
  auth: c.usuario ? { user: c.usuario, pass: c.senha } : undefined, connectionTimeout: 15e3, greetingTimeout: 15e3, socketTimeout: 30e3 });

/* Ao ligar, entra no servidor de e-mail sem mandar nada, para um erro de senha ou de endereço aparecer logo no registro. */
export async function conferirCorreio() {
  if (!ligado()) return console.log('E-mail: desligado (faltam EMAIL_HOST e EMAIL_USUARIO).');
  try { await (await abrir()).verify(); console.log('E-mail: ligado, entrada aceita pelo servidor de envio.'); }
  catch (e) { console.error('E-mail: o servidor de envio não aceitou a entrada.', e.code ?? '', e.responseCode ?? ''); }
}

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
/* EMAIL_TESTE: ao ligar, manda uma mensagem de teste para este endereço, uma vez só por endereço, pelo mesmo caminho dos avisos. */
export async function mandarTeste() {
  const para = c.teste;
  if (!para) return;
  if (!emailOk(para)) return console.error('E-mail de teste: endereço inválido em EMAIL_TESTE.');
  const chave = 'teste:' + createHash('sha256').update(para).digest('hex').slice(0, 40);
  if (await enviadoEm('teste', chave)) return console.log('E-mail de teste: já enviado antes para este endereço.');
  const foi = await avisar('teste', chave, para, 'E-mail de teste do Raio-X Predial', 'Olá.\n\nEsta é uma mensagem de teste do envio automático do Raio-X Predial. Se ela chegou, os avisos e relatórios também conseguem sair por este endereço.\n\nNão é preciso responder.');
  if (foi) console.log('E-mail de teste: aceito pelo servidor de envio.'); else console.error('E-mail de teste: não enviado.');
}
