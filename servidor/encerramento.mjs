/* Atraso e fim do contrato: avisos por e-mail, prazo de 60 dias para baixar os dados e exclusão automática.
   Trava: nada é apagado sem que o último aviso tenha saído por e-mail pelo menos 10 dias antes. */
import { config } from './config.mjs';
import { agora, hoje, linhas, pool, registrar, transacao, uma } from './banco.mjs';
import { apagarArquivos } from './arquivos.mjs';
import { avisar, enviadoEm, ligado } from './correio.mjs';
import * as cobranca from './cobranca.mjs';

export const DIAS_GUARDA = 60, DIAS_ULTIMO_AVISO = 15, DIAS_MINIMOS = 10, DIAS_SUSPENDER = 15;
const mais = (dia, n) => new Date(Date.parse(dia + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const br = d => d.split('-').reverse().join('/');
const maior = (a, b) => a > b ? a : b;
/* O horário do banco é UTC; o dia que vale é o de São Paulo. */
const diaDe = dt => new Date(dt.replace(' ', 'T') + 'Z').toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' });
const chaveFim = (cli, n) => `fim:${cli.fim_em}:${n}`;

/* Dia em que os dados podem ser apagados. Sem o último aviso enviado, a data anda. */
export async function diaDaExclusao(cli) {
  if (!cli.fim_em) return null;
  const ultimo = await enviadoEm(cli.id, chaveFim(cli, 2));
  return maior(mais(cli.fim_em, DIAS_GUARDA), mais(ultimo ? diaDe(ultimo) : hoje(), DIAS_MINIMOS));
}

/* O contrato acabou quando o cliente está sem acesso e a última assinatura foi encerrada na central. Se ele voltar, a contagem é desfeita. */
async function marcarFim(cli) {
  const p = await cobranca.assinaturaAtual(cli.id);
  const acabou = !await cobranca.temAcesso(cli.id) && !!p?.codigo && ['cancelada', 'estornada'].includes(p.situacao);
  if (acabou === !!cli.fim_em) return cli;
  cli.fim_em = acabou ? hoje() : null; cli.copia_em = null;
  await pool.query('UPDATE clientes SET fim_em = ?, copia_em = NULL WHERE id = ?', [cli.fim_em, cli.id]);
  await registrar({ nome: 'Sistema', cliente_id: cli.id }, acabou ? `Fim do contrato: ${cli.nome}` : `Contrato retomado: ${cli.nome}`);
  return cli;
}

async function avisarFim(cli) {
  const n = hoje() >= mais(cli.fim_em, DIAS_GUARDA - DIAS_ULTIMO_AVISO) ? 2 : 1, dia = br(await diaDaExclusao(cli));
  await avisar(cli.id, chaveFim(cli, n), cli.email, n === 2 ? `Último aviso: seus dados serão excluídos em ${dia}` : `Fim do contrato: baixe seus dados até ${dia}`,
    `Olá, ${cli.resp || cli.nome}.\n\nO contrato de ${cli.nome} com o Raio-X Predial terminou em ${br(cli.fim_em)}.\n\nOs dados ficam disponíveis até ${dia}. Depois dessa data, eles são excluídos automaticamente e não podem ser recuperados.\n\nPara guardar uma cópia, entre com o seu e-mail e a sua senha e escolha "Baixar meus dados". Para continuar usando a plataforma, faça uma nova assinatura na mesma tela.`);
  await avisar(cli.id, 'dona-' + chaveFim(cli, n), config.admin.email, `${cli.nome}: dados serão excluídos em ${dia}`,
    `O contrato de ${cli.nome} terminou em ${br(cli.fim_em)}. Os dados serão excluídos em ${dia}.\n\nPara guardar uma cópia, entre na administração, em "Fim de contrato", e escolha "Baixar backup".`);
}

/* Ficam o nome do cliente, o contrato aceito, os pedidos e as notas, que a lei manda guardar. O resto sai. */
async function excluir(cli) {
  const foi = await transacao(async c => {
    if (!await cobranca.semContrato(cli.id, c)) return false;
    const ids = (await linhas('SELECT id FROM predios WHERE cliente_id = ?', [cli.id], c)).map(p => p.id);
    await c.query('DELETE s FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id WHERE u.cliente_id = ?', [cli.id]);
    await c.query('DELETE FROM usuarios WHERE cliente_id = ?', [cli.id]);
    await c.query('DELETE FROM registros WHERE cliente_id = ?', [cli.id]);
    if (ids.length) for (const t of ['registros', 'torres']) await c.query(`DELETE FROM ${t} WHERE predio_id IN (?)`, [ids]);
    await c.query('DELETE FROM predios WHERE cliente_id = ?', [cli.id]);
    await c.query("UPDATE clientes SET tel = '', logo = NULL, divulgar = 0, nome_site = '', excluido_em = ?, removido_em = ? WHERE id = ?", [agora(), agora(), cli.id]);
    await registrar({ nome: 'Sistema' }, `Dados excluídos ${DIAS_GUARDA} dias após o fim do contrato: ${cli.nome}`, null, c);
    return true;
  });
  /* As fotos só saem do disco com a exclusão já gravada. Se falhar, a próxima volta termina. */
  if (foi) await apagarArquivos(cli.id);
}

async function avisarAtrasos() {
  for (const p of await linhas(`SELECT p.*, c.nome, c.resp, c.email FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
    WHERE p.atraso_desde IS NOT NULL AND p.atraso_desde < ? AND p.situacao NOT IN ('cancelada','estornada','recusada') AND c.removido_em IS NULL`, [hoje()])) {
    if (await cobranca.isento(p.cliente_id)) continue;
    const dia = n => mais(p.atraso_desde, n), n = hoje() >= dia(cobranca.DIAS_CANCELAR - 5) ? 3 : hoje() >= dia(DIAS_SUSPENDER - 5) ? 2 : 1;
    const corte = p.acesso ? `Sem o pagamento, o acesso é suspenso em ${br(dia(DIAS_SUSPENDER))} e a assinatura é cancelada em ${br(dia(cobranca.DIAS_CANCELAR))}.`
      : `O acesso está suspenso. Sem o pagamento, a assinatura é cancelada em ${br(dia(cobranca.DIAS_CANCELAR))}.`;
    await avisar(p.cliente_id, `atraso:${p.referencia.slice(0, 40)}:${p.atraso_desde}:${n}`, p.email, n === 3 ? 'Último aviso: sua assinatura será cancelada' : 'Mensalidade em atraso',
      `Olá, ${p.resp || p.nome}.\n\nA mensalidade de ${Number(p.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}, com vencimento em ${br(p.atraso_desde)}, está em aberto.\n\n${corte}\n\nPara pagar, entre na plataforma e abra "Minha assinatura". Se você já pagou, desconsidere este aviso.`);
  }
}

let rodando = false;
export async function rotinaDeEncerramento() {
  if (rodando) return; rodando = true;
  try {
    await avisarAtrasos().catch(e => console.error('avisos de atraso', e.message));
    for (const { id } of await linhas('SELECT DISTINCT c.id FROM clientes c JOIN arquivos a ON a.cliente_id = c.id WHERE c.excluido_em IS NOT NULL')) await apagarArquivos(id).catch(e => console.error('fim de contrato: arquivos', id, e.message));
    for (const { id } of await linhas('SELECT id FROM clientes WHERE removido_em IS NULL')) {
      try {
        const cli = await marcarFim(await uma('SELECT * FROM clientes WHERE id = ?', [id]));
        if (!cli.fim_em || !ligado()) continue;
        await avisarFim(cli);
        if (!await enviadoEm(id, chaveFim(cli, 2)) || hoje() < await diaDaExclusao(cli)) continue;
        /* Última conferência na central antes de apagar: se ela não responder ou o cliente tiver voltado, fica para depois. */
        await cobranca.conferirPedido(await cobranca.assinaturaAtual(id));
        if ((await marcarFim(cli)).fim_em) await excluir(cli);
      } catch (e) { console.error('fim de contrato', id, e.message); }
    }
  } finally { rodando = false; }
}
