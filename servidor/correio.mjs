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

export const enviadoEm = async (clienteId, chave, con = pool) => (await uma('SELECT enviado_em FROM emails WHERE cliente_id = ? AND chave = ?', [clienteId, chave], con))?.enviado_em ?? null;
const escapar = t => String(t).replace(/[&<>"']/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x]);
/* A mesma mensagem com a cara do site. Uma linha só com "Rótulo: https://..." vira botão; os outros endereços viram links. */
export function comoHtml(texto) {
  const ligar = t => escapar(t).replace(/https:\/\/[^\s<]+?(?=[.,;:)]?(?:\s|$))/g, u => `<a href="${u}" style="color:#0d2236">${u}</a>`).replace(/\n/g, '<br>');
  const corpo = String(texto).trim().split(/\n{2,}/).map(p => {
    const b = /^([^\n:]{2,40}): (https:\/\/\S+)$/.exec(p);
    return b ? `<p style="margin:22px 0"><a href="${escapar(b[2])}" style="display:inline-block;background:#ffd600;color:#0d2236;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:6px">${escapar(b[1])}</a></p>`
      : `<p style="margin:0 0 16px">${ligar(p)}</p>`;
  }).join('\n');
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;padding:24px 12px;background:#eef0f3;font-family:Arial,Helvetica,sans-serif;color:#191e24">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff">
<tr><td style="background:#0d2236;border-bottom:4px solid #ffd600;padding:18px 28px"><b style="color:#ffd600;font-size:17px">RAIO-X PREDIAL</b><br><span style="color:#c8d2dc;font-size:13px">Gestão de manutenção predial</span></td></tr>
<tr><td style="padding:28px;font-size:16px;line-height:1.55">${corpo}</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #dadee3;font-size:13px;line-height:1.5;color:#606872">Raio-X Predial · <a href="${escapar(config.site)}" style="color:#606872">${escapar(config.site.replace(/^https?:\/\//, ''))}</a><br>WL Educação, Tecnologia e Inovação Ltda</td></tr>
</table></td></tr></table></body></html>`;
}
async function despachar(para, assunto, texto, { anexos = [], simples = false } = {}) {
  await (await abrir()).sendMail({ from: { name: 'Raio-X Predial', address: c.de }, to: { name: '', address: para }, subject: assunto, text: `${texto}\n\nRaio-X Predial\n${config.site}`, ...(simples ? {} : { html: comoHtml(texto) }), ...(anexos.length ? { attachments: anexos } : {}) });
}
/* Código de entrada: sai direto, sem ficar na lista de mensagens. */
export const mandarCodigo = (para, codigo, minutos, ip) => despachar(para, 'Seu código para entrar no Raio-X Predial',
  `Seu código de entrada é ${codigo}\n\nDigite estes 6 números na tela de entrada. Ele vale por ${minutos} minutos e serve uma vez só.\n\nPedido feito pelo endereço de internet ${ip || 'não informado'}. Nunca passe este código a ninguém: a nossa equipe não pede.\n\nSe não foi você, alguém sabe a sua senha. Entre na plataforma e troque a senha agora.`);
const tipoDaChave = k => /^RXP-/.test(k) ? 'atraso' : k.startsWith('dona-') ? 'fim' : k.split(':')[0];
/* Responde true só quando este aviso já foi aceito pelo servidor de e-mail, agora ou antes. */
export async function avisar(clienteId, chave, para, assunto, texto, anexos = []) {
  if (!ligado() || !para) return false;
  /* A hospedagem liga mais de um processo do site, e todos rodam as rotinas. A trava fica no banco: quem chega depois espera e vê que já saiu.
     Se um processo cair, a trava cai com a conexão dele. */
  const unica = createHash('sha256').update(clienteId + '|' + chave).digest('hex'), con = await pool.getConnection();
  let trava = false;
  try {
    trava = (await uma('SELECT GET_LOCK(?, 90) AS ok', [unica], con)).ok === 1;
    if (await enviadoEm(clienteId, chave, con)) return true;
    if (!trava) return false;
    /* O contrato vai inteiro, com o CPF ou CNPJ: o texto dele não fica guardado. */
    const contrato = chave.startsWith('contrato:');
    let foi = true;
    try { await despachar(para, assunto, texto, { anexos, simples: contrato }); }
    catch (e) { foi = false; console.error('e-mail não enviado', chave, e.code ?? e.message); }
    if (foi) await con.query('INSERT IGNORE INTO emails (cliente_id, chave, enviado_em) VALUES (?,?,?)', [clienteId, chave, agora()]);
    /* Uma linha por aviso: se falhar e depois sair, a mesma linha muda de situação. */
    await con.query('INSERT INTO mensagens (id, em, cliente_id, tipo, para, assunto, texto, anexos, st) VALUES (?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE em = VALUES(em), para = VALUES(para), assunto = VALUES(assunto), texto = VALUES(texto), st = VALUES(st)',
      [unica, agora(), clienteId, tipoDaChave(chave), para, assunto.slice(0, 300), contrato ? '' : texto, anexos.length, foi ? 'enviado' : 'falhou']).catch(e => console.error('registro do e-mail', e.message));
    return foi;
  } finally { if (trava) await con.query('SELECT RELEASE_LOCK(?)', [unica]).then(() => con.release(), () => con.destroy()); else con.release(); }
}
/* E-mail mandado pela administração. A chave vem da tela e impede que dois cliques mandem duas vezes. Responde a situação. */
export async function mandar({ chave, usuarioId, clienteId = null, tipo, para, assunto, texto, anexos = [] }) {
  try { await pool.query('INSERT INTO mensagens (id, em, cliente_id, usuario_id, tipo, para, assunto, texto, anexos, st) VALUES (?,?,?,?,?,?,?,?,?,?)', [chave, agora(), clienteId, usuarioId, tipo, para, assunto.slice(0, 300), texto, anexos.length, 'enviando']); }
  catch (e) {
    if (e.code !== 'ER_DUP_ENTRY') throw e;
    const [r] = await pool.query("UPDATE mensagens SET st = 'enviando', em = ?, para = ?, assunto = ?, texto = ? WHERE id = ? AND usuario_id = ? AND st = 'falhou'", [agora(), para, assunto.slice(0, 300), texto, chave, usuarioId]);
    if (!r.affectedRows) return (await uma('SELECT st FROM mensagens WHERE id = ?', [chave])).st;
  }
  let st = 'enviado';
  try { await despachar(para, assunto, texto, { anexos }); } catch (e) { st = 'falhou'; console.error('e-mail da administração não enviado', e.code ?? e.message); }
  await pool.query('UPDATE mensagens SET st = ? WHERE id = ?', [st, chave]);
  return st;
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
