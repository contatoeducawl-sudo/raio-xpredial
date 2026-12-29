/* Atraso e fim do contrato: avisos por e-mail, prazo de 60 dias para baixar os dados e exclusão automática.
   Trava: nada é apagado sem que o último aviso tenha saído por e-mail pelo menos 10 dias antes. */
import { createHash } from 'node:crypto';
import { config } from './config.mjs';
import { agora, hoje, linhas, pool, registrar, transacao, uma } from './banco.mjs';
import { apagarArquivos } from './arquivos.mjs';
import { avisar, enviadoEm, ligado } from './correio.mjs';
import * as cobranca from './cobranca.mjs';

export const DIAS_GUARDA = 60, DIAS_ULTIMO_AVISO = 15, DIAS_MINIMOS = 10, DIAS_SUSPENDER = 10, DIAS_REPETIR = 3;
const faltam = (de, ate) => Math.round((Date.parse(ate) - Date.parse(de)) / 864e5);
/* Aviso da vez: 6 e 3 dias antes de vencer, no dia, e depois do primeiro dia de atraso a cada 3 dias. Nulo: ainda não é hora. */
export function avisoDaVez(vencimento, dia) {
  const n = faltam(dia, vencimento);
  return n > DIAS_REPETIR * 2 ? null : n > 0 ? `antes:${Math.ceil(n / DIAS_REPETIR)}` : n === 0 ? 'hoje' : `atraso:${Math.floor((-n - 1) / DIAS_REPETIR)}`;
}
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
  /* Nos últimos 15 dias, o cliente recebe de novo a cada 3 dias. */
  const ultimo = n === 2 && await enviadoEm(cli.id, chaveFim(cli, 2)), vez = ultimo ? Math.floor(faltam(diaDe(ultimo), hoje()) / DIAS_REPETIR) : 0;
  if (vez > 0 && hoje() < await diaDaExclusao(cli)) await avisar(cli.id, `${chaveFim(cli, 2)}:${vez}`, cli.email, `Lembrete: seus dados serão excluídos em ${dia}`,
    `Olá, ${cli.resp || cli.nome}.\n\nOs dados de ${cli.nome} no Raio-X Predial serão excluídos em ${dia} e não poderão ser recuperados.\n\nPara guardar uma cópia, entre com o seu e-mail e a sua senha e escolha "Baixar meus dados". Se você já baixou, desconsidere este aviso.`);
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
    await c.query('DELETE FROM mensagens WHERE cliente_id = ?', [cli.id]);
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

/* ---------- cobrança ---------- */
const reais = v => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/* A página de pagamento só existe enquanto há o que pagar. */
const comoPagar = p => p.link?.startsWith('https:') ? `Ver boleto, Pix ou cartão: ${p.link}\n\nA cobrança também está em "Minha assinatura", na plataforma.` : 'Para ver a cobrança, entre na plataforma e abra "Minha assinatura".';
const ola = p => `Olá, ${p.resp || p.nome}.`;
/* Os mesmos textos servem ao envio automático e aos modelos da tela "E-mails". */
const TEXTOS = {
  fatura(p, venc) {
    return { assunto: venc === hoje() ? 'Sua mensalidade vence hoje' : `Sua fatura do Raio-X Predial vence em ${br(venc)}`,
      texto: `${ola(p)}\n\nA mensalidade de ${reais(p.valor)} do Raio-X Predial vence em ${br(venc)}.\n\n${comoPagar(p)}\n\nSe você já pagou, desconsidere este aviso.` };
  },
  atraso(p) {
    const dia = n => mais(p.atraso_desde, n), ultimo = hoje() >= dia(cobranca.DIAS_CANCELAR - DIAS_REPETIR);
    const corte = p.acesso ? `Sem o pagamento, o acesso é suspenso em ${br(dia(DIAS_SUSPENDER))} e a assinatura é cancelada em ${br(dia(cobranca.DIAS_CANCELAR))}.`
      : `O acesso está suspenso. Sem o pagamento, a assinatura é cancelada em ${br(dia(cobranca.DIAS_CANCELAR))}.`;
    return { assunto: ultimo ? 'Último aviso: sua assinatura será cancelada' : 'Pagamento não recebido: mensalidade em atraso',
      texto: `${ola(p)}\n\nAinda não recebemos a mensalidade de ${reais(p.valor)}, com vencimento em ${br(p.atraso_desde)}.\n\n${corte}\n\n${comoPagar(p)}\n\nSe você já pagou, desconsidere este aviso.` };
  },
  pago(p) {
    return { assunto: 'Pagamento recebido. Obrigado!',
      texto: `${ola(p)}\n\nRecebemos o pagamento de ${reais(p.valor)} do Raio-X Predial em ${br(p.pago_em)}.${p.acesso && p.acesso_ate >= hoje() ? ` O acesso está liberado até ${br(p.acesso_ate)}.` : ''}\n\nQuando a nota fiscal for emitida, ela aparece em "Minha assinatura".` };
  },
  nota(p) { return { assunto: 'Sua nota fiscal do Raio-X Predial', texto: `${ola(p)}\n\nA nota fiscal da sua mensalidade está disponível.\n\nAbrir a nota fiscal: ${p.nota_fiscal}\n\nEla também fica em "Minha assinatura", na plataforma.` }; },
  cancelada(p) {
    return { assunto: 'Sua assinatura do Raio-X Predial foi cancelada',
      texto: `${ola(p)}\n\nA assinatura de ${p.nome} foi cancelada, e não haverá novas cobranças.${p.acesso && p.acesso_ate >= hoje() ? ` O acesso continua até ${br(p.acesso_ate)}.` : ''}\n\n${p.estorno_link ? `Para receber a devolução, informe a sua conta bancária nesta página:\n\nInformar a conta: ${p.estorno_link}` : 'Se você pediu reembolso, acompanhe o andamento em "Minha assinatura".'}\n\nSe você não pediu o cancelamento, responda a este e-mail.` };
  },
  devolvendo(p) {
    return { assunto: 'Recebemos o seu pedido de reembolso', texto: `${ola(p)}\n\nRecebemos o pedido de reembolso de ${reais(p.valor)}.\n\n${p.estorno_link ? `Para receber a devolução, informe a sua conta bancária nesta página:\n\nInformar a conta: ${p.estorno_link}` : 'Ele está em análise. O andamento aparece em "Minha assinatura".'}` };
  },
  estornada(p) { return { assunto: 'Reembolso feito', texto: `${ola(p)}\n\nO reembolso de ${reais(p.valor)} do Raio-X Predial foi feito. O prazo para o valor aparecer depende do seu banco ou cartão.` }; }
};
const pedidosCom = (onde, dados) => linhas(`SELECT p.*, c.nome, c.resp, c.email FROM pedidos p JOIN clientes c ON c.id = p.cliente_id WHERE c.removido_em IS NULL AND p.codigo IS NOT NULL AND ${onde}`, dados);
const mandarAviso = (p, chave, m) => avisar(p.cliente_id, chave, p.email, m.assunto, m.texto);
const refDe = p => p.referencia.slice(0, 40);

async function avisarVencimentos() {
  for (const p of await pedidosCom('(p.atraso_desde IS NULL OR p.atraso_desde >= ?)', [hoje()])) {
    const venc = cobranca.proximaCobranca(p), vez = venc && venc >= hoje() && avisoDaVez(venc, hoje());
    if (!vez || await cobranca.isento(p.cliente_id)) continue;
    await mandarAviso(p, `vence:${refDe(p)}:${venc}:${vez}`, TEXTOS.fatura(p, venc));
  }
}
async function avisarAtrasos() {
  for (const p of await pedidosCom("p.atraso_desde IS NOT NULL AND p.atraso_desde < ? AND p.situacao NOT IN ('cancelada','estornada','recusada')", [hoje()])) {
    if (await cobranca.isento(p.cliente_id)) continue;
    await mandarAviso(p, `${refDe(p)}:${p.atraso_desde}:${avisoDaVez(p.atraso_desde, hoje())}`, TEXTOS.atraso(p));
  }
}
/* Pagamento, nota fiscal, cancelamento e reembolso: um e-mail por acontecimento. Roda a cada aviso da central e de hora em hora. */
export async function avisarPagamentos(clienteId = null) {
  if (!ligado()) return;
  const so = clienteId ? ' AND p.cliente_id = ?' : '', q = clienteId ? [clienteId] : [];
  for (const p of await pedidosCom("p.pago_em >= ? AND p.situacao IN ('ativa','paga','teste')" + so, [hoje(-7), ...q])) await mandarAviso(p, `pago:${refDe(p)}:${p.pago_em}`, TEXTOS.pago(p));
  for (const p of await pedidosCom("p.pago_em >= ? AND p.nota_fiscal LIKE 'https:%' AND p.situacao IN ('ativa','paga','teste')" + so, [hoje(-45), ...q])) await mandarAviso(p, 'nota:' + createHash('sha256').update(p.nota_fiscal).digest('hex').slice(0, 40), TEXTOS.nota(p));
  for (const p of await pedidosCom("p.situacao IN ('cancelada','devolvendo','estornada')" + so, q)) {
    const chave = `${p.situacao}:${refDe(p)}`;
    /* Cancelada para dar lugar a uma isenção: não há o que avisar, nem agora nem quando a isenção acabar. */
    if (await cobranca.isento(p.cliente_id)) await pool.query('INSERT IGNORE INTO emails (cliente_id, chave, enviado_em) VALUES (?,?,?)', [p.cliente_id, chave, agora()]);
    else await mandarAviso(p, chave, TEXTOS[p.situacao](p));
  }
}
/* Modelos prontos para a administração mandar a um cliente. Só aparecem os que fazem sentido agora. */
export async function modelosDe(cli) {
  const a = await cobranca.assinaturaAtual(cli.id);
  if (!a?.codigo) return [];
  const p = { ...a, nome: cli.nome, resp: cli.resp }, venc = cobranca.proximaCobranca(p), l = [], por = (id, nome, m) => l.push({ id, nome, ...m });
  if (p.atraso_desde && p.atraso_desde < hoje() && !['cancelada', 'estornada'].includes(p.situacao)) por('atraso', 'Pagamento não recebido', TEXTOS.atraso(p));
  else if (venc && venc >= hoje()) por('fatura', 'Fatura ou boleto', TEXTOS.fatura(p, venc));
  if (p.pago_em && ['ativa', 'paga', 'teste', 'atrasada'].includes(p.situacao)) por('pago', 'Pagamento recebido', TEXTOS.pago(p));
  if (p.nota_fiscal) por('nota', 'Nota fiscal', TEXTOS.nota(p));
  if (TEXTOS[p.situacao] && ['cancelada', 'devolvendo', 'estornada'].includes(p.situacao)) por(p.situacao, { cancelada: 'Cancelamento', devolvendo: 'Reembolso pedido', estornada: 'Reembolso feito' }[p.situacao], TEXTOS[p.situacao](p));
  return l;
}

let rodando = false;
export async function rotinaDeEncerramento() {
  if (rodando) return; rodando = true;
  try {
    await avisarVencimentos().catch(e => console.error('avisos de vencimento', e.message));
    await avisarPagamentos().catch(e => console.error('avisos de pagamento', e.message));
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
