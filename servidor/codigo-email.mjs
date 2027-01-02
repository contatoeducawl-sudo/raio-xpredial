/* Código de entrada por e-mail: depois da senha certa, quem entra com e-mail digita os 6 números que acabou de receber.
   Quem ligou o aplicativo autenticador usa o número dele, e nenhum e-mail sai. Fica no banco porque a hospedagem liga mais de um processo. */
import { createHmac, randomInt } from 'node:crypto';
import { config } from './config.mjs';
import { agora, pool, uma } from './banco.mjs';
import { ligado, mandarCodigo } from './correio.mjs';
import { Recusa } from './seguranca.mjs';

const MINUTOS = 10, TENTATIVAS = 5, ENVIOS = 5, JANELA = 15, ESPERA = 30;
/* ENTRADA_EMAIL=desligada é a saída de emergência, se o e-mail da hospedagem parar e ninguém conseguir entrar. */
/* O código protege o painel da administração. O zelador entra só com a senha, pelo e-mail ou pelo código do prédio. */
export const pedeCodigo = u => !!u.email && u.perfil !== 'zelador' && !u.duas_etapas && config.entradaEmail && ligado();
const resumo = (u, c) => createHmac('sha256', config.segredoSite).update(`entrada:${u.id}:${c}`).digest('hex');
const escondido = e => { const [n, d] = e.split('@'); return `${n.slice(0, 2)}***@${d}`; };

/* Manda um código novo. O que saiu há pouco continua valendo, para dois cliques não mandarem dois e-mails. */
export async function pedirCodigo(u, { ip, outro = false }) {
  const para = escondido(u.email), v = await uma('SELECT * FROM codigos_entrada WHERE usuario_id = ?', [u.id]);
  const vale = v && v.resumo && v.expira_em > agora() && v.tentativas < TENTATIVAS;
  if (vale && v.enviado_em > agora(-(outro ? ESPERA : 60) * 1e3)) return { para, novo: false };
  const mesma = v && v.janela_em > agora(-JANELA * 6e4), envios = mesma ? v.envios + 1 : 1;
  if (envios > ENVIOS) throw new Recusa(`Muitos códigos pedidos. Espere ${JANELA} minutos e tente de novo.`, 429);
  const c = String(randomInt(1e6)).padStart(6, '0');
  await pool.query(`INSERT INTO codigos_entrada (usuario_id, resumo, expira_em, tentativas, enviado_em, janela_em, envios) VALUES (?,?,?,0,?,?,?)
    ON DUPLICATE KEY UPDATE resumo = VALUES(resumo), expira_em = VALUES(expira_em), tentativas = 0, enviado_em = VALUES(enviado_em), janela_em = VALUES(janela_em), envios = VALUES(envios)`,
  [u.id, resumo(u, c), agora(MINUTOS * 6e4), agora(), mesma ? v.janela_em : agora(), envios]);
  try { await mandarCodigo(u.email, c, MINUTOS, ip); } catch (e) {
    console.error('código de entrada não enviado', e.code ?? e.message);
    await pool.query("UPDATE codigos_entrada SET resumo = '' WHERE usuario_id = ?", [u.id]);
    throw new Recusa('Não conseguimos enviar o código para o seu e-mail agora. Tente de novo em alguns minutos.', 503);
  }
  return { para, novo: true };
}
/* Cada tentativa é contada antes de conferir, e o código certo vale uma vez só. Responde 'ok', 'errado' ou 'vencido'. */
export async function conferirCodigo(u, c) {
  const [t] = await pool.query("UPDATE codigos_entrada SET tentativas = tentativas + 1 WHERE usuario_id = ? AND resumo <> '' AND tentativas < ? AND expira_em > ?", [u.id, TENTATIVAS, agora()]);
  if (!t.affectedRows) return 'vencido';
  const [r] = await pool.query("UPDATE codigos_entrada SET resumo = '' WHERE usuario_id = ? AND resumo = ?", [u.id, resumo(u, String(c).replace(/\D/g, ''))]);
  return r.affectedRows === 1 ? 'ok' : 'errado';
}
