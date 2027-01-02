/* Assinaturas: tudo o que fala com a WL Central. O acesso do cliente só muda pelo que ela responde. */
import { CentralWL, ErroCentral } from './central-wl.mjs';
import { config } from './config.mjs';
import { agora, hoje, linhas, pool, registrar, transacao, uma } from './banco.mjs';
import { documentoOk, celular, digitos, novoId, Recusa, resumoDocumento } from './seguranca.mjs';
import { listaDeProdutos, montarCarrinho } from './produtos.mjs';

const { url, chave, segredo } = config.central;
export const central = url && chave && segredo ? new CentralWL(url, chave, segredo) : null;
/* A central recusa cobranças abaixo deste valor. */
const MINIMO = 5;
const ABAIXO_DO_MINIMO = 'Com este desconto a mensalidade ficaria abaixo de R$ 5,00, o mínimo que a cobrança aceita. Use um desconto menor ou a isenção (100%).';
export const aberta = () => config.cobranca === 'central' && !!central;

const INSTANTES = 'O pagamento está indisponível agora. Tente de novo em instantes. Nada foi cobrado.';
export const FECHADA = 'As assinaturas pelo site abrem em breve.';
const FORMAS = new Set(['UNDEFINED', 'BOLETO', 'PIX', 'CREDIT_CARD']);
/* Situações em que não existe mais assinatura em andamento. "recusada" é só do site: a central não aceitou o pedido. */
const ENCERRADAS = ['cancelada', 'estornada', 'recusada'];

/* 4xx é recusa e a mensagem vai para o cliente. 0, 5xx e problema de chave: tente de novo com a mesma referência. */
function traduzir(e) {
  if (!(e instanceof ErroCentral)) return e;
  if (e.status >= 400 && e.status < 500 && ![401, 403, 408, 429].includes(e.status)) return new Recusa(e.message, e.status === 404 ? 422 : e.status, { recusada: true });
  console.error('central indisponível', e.status);
  return new Recusa(INSTANTES, 503);
}
const pedir = async fn => { if (!central) throw new Recusa(INSTANTES, 503); try { return await fn(central); } catch (e) { throw traduzir(e); } };

/* Duas filas por cliente. A de pedidos (comprar, mudar, cancelar, reembolsar) pode esperar a central.
   A de gravação (consultar e gravar) nunca espera a outra: a central pode mandar o aviso ANTES de responder
   ao pedido, e com uma fila só um ficaria esperando o outro. */
const filas = new Map();
async function emFila(nome, fn) {
  const antes = filas.get(nome) ?? Promise.resolve();
  const minha = antes.catch(() => {}).then(fn);
  filas.set(nome, minha);
  try { return await minha; } finally { if (filas.get(nome) === minha) filas.delete(nome); }
}
const umPedidoPorVez = (clienteId, fn) => emFila('pedido:' + clienteId, fn);
const umaGravacaoPorVez = (clienteId, fn) => emFila('gravar:' + clienteId, fn);

/* ---------- leitura ---------- */
const acessoPago = async (clienteId, c = pool) => !!(await uma('SELECT 1 AS s FROM pedidos WHERE cliente_id = ? AND acesso = 1 LIMIT 1', [clienteId], c));
export const temAcesso = async clienteId => await acessoPago(clienteId) || await isento(clienteId);
/* A assinatura em andamento; sem nenhuma, a última que existiu. */
export const assinaturaAtual = (clienteId, c = pool) =>
  uma(`SELECT * FROM pedidos WHERE cliente_id = ? AND situacao <> 'recusada' ORDER BY (situacao IN ('cancelada','estornada')), criado_em DESC LIMIT 1`, [clienteId], c);
const emAndamento = (clienteId, c = pool) => uma('SELECT * FROM pedidos WHERE cliente_id = ? AND situacao NOT IN (?) ORDER BY criado_em DESC LIMIT 1', [clienteId, ENCERRADAS], c);
export const torresCobradas = (clienteId, c = pool) => linhas(`SELECT t.*, p.nome AS predio FROM torres t JOIN predios p ON p.id = t.predio_id
  WHERE p.cliente_id = ? AND p.removido_em IS NULL AND p.liberado_em IS NOT NULL ORDER BY p.criado_em, t.predio_id, t.ordem`, [clienteId], c);
export const cortesiasAtivas = (clienteId, c = pool) => linhas('SELECT * FROM cortesias WHERE cliente_id = ? AND encerrada_em IS NULL AND inicio <= ? AND (fim IS NULL OR fim >= ?) ORDER BY criado_em', [clienteId, hoje(), hoje()], c);
export const carrinhoDe = async (clienteId, c = pool) => montarCarrinho(await torresCobradas(clienteId, c), await cortesiasAtivas(clienteId, c));
/* Isento: 100% para o cliente inteiro, ou para todas as torres dele. Usa a plataforma sem assinatura na central, que não cobra valor zero. */
export async function isento(clienteId, c = pool) {
  const l = (await cortesiasAtivas(clienteId, c)).filter(x => x.percentual === 100);
  if (!l.length) return false;
  if (l.some(x => !x.predio_id)) return true;
  const car = montarCarrinho(await torresCobradas(clienteId, c), l);
  return car.itens.length > 0 && car.valor === 0;
}

const podeReembolsar = p => !!p.codigo && !!p.pago_em && p.pago_em === p.primeiro_pago_em && p.pago_em >= hoje(-7) && !p.estorno_link && !['estornada', 'devolvendo', 'cancelada'].includes(p.situacao);
export function retratoPedido(p) {
  return {
    referencia: p.referencia, codigo: p.codigo, itens: JSON.parse(p.itens), desconto: Number(p.desconto), valor: Number(p.valor), forma: p.forma,
    situacao: p.situacao, acesso: !!p.acesso, acesso_ate: p.acesso_ate, teste_ate: p.teste_ate, vencimento: p.vencimento, pago_em: p.pago_em,
    link: p.link, nota_fiscal: p.nota_fiscal, estorno_link: p.estorno_link, criado_em: p.criado_em.slice(0, 10),
    pode_cancelar: !!p.codigo && !ENCERRADAS.includes(p.situacao) && p.situacao !== 'devolvendo', pode_reembolsar: podeReembolsar(p)
  };
}

/* ---------- gravar o que a central respondeu ---------- */
const endereco = v => { try { const u = new URL(v); return u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === '127.0.0.1') ? u.href.slice(0, 500) : null; } catch { return null; } };
const data = v => /^\d{4}-\d\d-\d\d/.test(v ?? '') ? String(v).slice(0, 10) : null;
/* Vencimento mais antigo sem pagamento. Um pagamento novo recomeça a conta; com tudo em dia, fica vazio. */
function atrasoDesde(p, v, pago) {
  const venc = data(v.vencimento);
  if (!venc || venc >= hoje() || !['atrasada', 'vencida', 'aguardando', 'aberta'].includes(v.situacao)) return null;
  return p.atraso_desde && p.atraso_desde < venc && p.pago_em === pago ? p.atraso_desde : venc;
}
const aplicarVenda = v => transacao(async c => {
  const p = await uma('SELECT * FROM pedidos WHERE referencia = ? FOR UPDATE', [String(v?.referencia ?? '')], c);
  if (!p || !v.codigo || (p.codigo && p.codigo !== v.codigo)) { console.error('venda da central sem pedido correspondente no site'); return false; }
  const itens = Array.isArray(v.itens) && v.itens.length ? JSON.stringify(v.itens.map(i => ({ produto: String(i.produto), quantidade: Number(i.quantidade) }))) : p.itens;
  const pago = data(v.pago_em);
  await c.query(`UPDATE pedidos SET codigo = ?, itens = ?, valor = ?, situacao = ?, acesso = ?, acesso_ate = ?, teste_ate = ?, vencimento = ?, pago_em = ?,
    primeiro_pago_em = COALESCE(primeiro_pago_em, ?), link = ?, nota_fiscal = ?, estorno_link = ?, atraso_desde = ?, conferido_em = ? WHERE referencia = ?`,
  [v.codigo, itens, Number(v.valor) || p.valor, String(v.situacao).slice(0, 20), v.acesso === true ? 1 : 0, data(v.acesso_ate), data(v.teste_ate) ?? p.teste_ate, data(v.vencimento), pago,
    pago, endereco(v.link), endereco(v.nota_fiscal), endereco(v.estorno_link), atrasoDesde(p, v, pago), agora(), p.referencia]);
  return true;
});
/* Depois de um pedido à central: grava a situação de agora. Se a consulta falhar, vale a resposta do próprio pedido. */
const gravarResposta = (clienteId, v) => umaGravacaoPorVez(clienteId, async () => aplicarVenda(await central.consultar(v.codigo).catch(() => v)));

/* Consulta a central e grava. Se o pedido ficou sem código (a central não respondeu na hora), procura pela referência. */
export const conferirPedido = p => umaGravacaoPorVez(p.cliente_id, async () => {
  const atual = await uma('SELECT * FROM pedidos WHERE referencia = ?', [p.referencia]);
  let v;
  if (atual.codigo) v = await pedir(c => c.consultar(atual.codigo));
  else {
    v = (await pedir(c => c.listar({ referencia: atual.referencia }))).vendas?.find(x => x.referencia === atual.referencia);
    if (!v) return false;
  }
  return aplicarVenda(v);
});

/* ---------- avisos da central ---------- */
export async function receberAviso(corpo, cabecalhos) {
  const a = central ? await central.lerAviso(corpo, cabecalhos) : null;
  if (!a) return 401;
  if (a.evento === 'ligacao_teste') return 200;
  try {
    const p = await uma('SELECT cliente_id FROM pedidos WHERE referencia = ?', [String(a.referencia ?? '')]);
    if (!p) { console.error('aviso da central para um pedido que não é deste site'); return 200; }
    await umaGravacaoPorVez(p.cliente_id, async () => aplicarVenda(await central.consultar(a.codigo)));
    return 200;
  } catch (e) { console.error('aviso da central', e.message); return 500; }
}

/* Comprar, mudar e excluir passam por esta trava: um espera o outro terminar. */
async function travarCliente(clienteId, c) {
  if ((await uma('SELECT excluido_em FROM clientes WHERE id = ? FOR UPDATE', [clienteId], c))?.excluido_em) throw new Recusa('Os dados deste contrato já foram excluídos. Faça um novo cadastro para assinar.', 410);
}
/* Dentro da transação que apaga: trava o cliente e confirma que não há pedido em andamento, acesso ou isenção. */
export async function semContrato(clienteId, c) {
  await travarCliente(clienteId, c);
  return !await emAndamento(clienteId, c) && !await acessoPago(clienteId, c) && !await isento(clienteId, c);
}

/* ---------- comprar ---------- */
/* Dia de vencimento aceito no contrato (item 3.3). A central leva a primeira mensalidade à primeira data com esse dia depois do teste grátis. */
const diaEscolhido = cliente => { try { const n = JSON.parse(cliente.aceite ?? 'null')?.dia; return Number.isInteger(n) && n >= 1 && n <= 28 ? n : null; } catch { return null; } };
/* A nota fiscal pede o endereço de quem paga. Vai à central e não fica gravado aqui. */
export function lerEndereco(b) {
  if (b.cep === undefined && b.numero === undefined) return {}; // página aberta antes desta versão: a compra segue e a central pede o endereço na hora da nota
  const cep = digitos(b.cep), numero = String(b.numero ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);
  if (cep.length !== 8 || !numero) throw new Recusa('Informe o CEP, com 8 números, e o número do endereço.');
  return { cep, numero };
}
export async function comprar({ usuario, cliente, documento, endereco, forma, chave: tentativa }) {
  if (!aberta()) throw new Recusa(FECHADA, 403, { fechada: true });
  if (!documentoOk(documento)) throw new Recusa('CPF ou CNPJ inválido. Confira os números.', 422);
  forma = String(forma || 'UNDEFINED').toUpperCase();
  if (!FORMAS.has(forma)) throw new Recusa('Escolha a forma de pagamento.');
  if (!/^[\w-]{16,64}$/.test(tentativa ?? '')) throw new Recusa('Atualize a página e tente de novo.');
  const doc = resumoDocumento(documento);
  return umPedidoPorVez(cliente.id, async () => {
    const pendente = await emAndamento(cliente.id);
    /* Um pedido que ficou sem resposta pode ter sido criado na central: confere antes de abrir outro. */
    if (pendente && !pendente.codigo) {
      const v = (await pedir(c => c.listar({ referencia: pendente.referencia }))).vendas?.find(x => x.referencia === pendente.referencia);
      if (v) await gravarResposta(cliente.id, v);
    }
    const p = await transacao(async c => {
      await travarCliente(cliente.id, c);
      const ja = await emAndamento(cliente.id, c);
      if (ja?.codigo) return ja;
      if (await isento(cliente.id, c)) throw new Recusa('Esta conta está isenta: não há nada a pagar.', 409);
      const car = await carrinhoDe(cliente.id, c);
      if (!car.itens.length) throw new Recusa('Cadastre as torres e o número de unidades antes de assinar.');
      if (car.valor < MINIMO) throw new Recusa(ABAIXO_DO_MINIMO, 409);
      const itens = JSON.stringify(car.itens);
      if (ja) {
        if (ja.itens === itens && Number(ja.valor) === car.valor && ja.doc_resumo === doc && ja.forma === forma) return ja;
        await c.query("UPDATE pedidos SET situacao = 'recusada' WHERE referencia = ?", [ja.referencia]);
      }
      const usou = await uma('SELECT 1 AS s FROM pedidos WHERE (cliente_id = ? OR doc_resumo = ?) AND teste_ate IS NOT NULL LIMIT 1', [cliente.id, doc], c);
      const repetida = await uma('SELECT 1 AS s FROM pedidos WHERE chave = ?', [tentativa], c);
      const ref = 'RXP-' + novoId().toUpperCase();
      await c.query(`INSERT INTO pedidos (referencia, cliente_id, usuario_id, chave, itens, desconto, valor, forma, doc_resumo, sem_teste, criado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [ref, cliente.id, usuario.id, repetida ? novoId() + novoId() : tentativa, itens, car.desconto, car.valor, forma, doc, usou ? 1 : 0, agora()]);
      await c.query('UPDATE clientes SET doc_final = ? WHERE id = ?', [digitos(documento).slice(-2), cliente.id]);
      return uma('SELECT * FROM pedidos WHERE referencia = ?', [ref], c);
    });
    if (p.codigo) return p;
    let v;
    try {
      v = await pedir(c => c.vender({
        referencia: p.referencia, itens: JSON.parse(p.itens), desconto: Number(p.desconto), forma: p.forma, parcelas: 1, retorno: config.site + '/obrigado',
        ...(p.sem_teste ? { sem_teste: true } : {}),
        ...(diaEscolhido(cliente) ? { dia_vencimento: diaEscolhido(cliente) } : {}),
        cliente: { nome: cliente.nome, documento: digitos(documento), email: cliente.email, telefone: celular(cliente.tel) || digitos(cliente.tel), ...endereco }
      }));
    } catch (e) {
      if (e.extra?.recusada) await pool.query("UPDATE pedidos SET situacao = 'recusada' WHERE referencia = ? AND codigo IS NULL", [p.referencia]);
      throw e;
    }
    await gravarResposta(cliente.id, v);
    return uma('SELECT * FROM pedidos WHERE referencia = ?', [p.referencia]);
  });
}

/* ---------- mudar torres ou cortesias: a assinatura acompanha, ou nada muda ----------
   manterIsencao: recusa a mudança que tiraria o acesso de quem usa sem pagar.
   encerrar: se não sobrar nada a cobrar, cancela a assinatura na central. */
async function mudarCobranca(clienteId, mudar, { manterIsencao = false, encerrar = false } = {}) {
  return umPedidoPorVez(clienteId, async () => {
    let nova = null;
    const r = await transacao(async c => {
      await travarCliente(clienteId, c);
      const dependia = manterIsencao && !await acessoPago(clienteId, c) && await isento(clienteId, c);
      const r = await mudar(c);
      const p = await emAndamento(clienteId, c), livre = await isento(clienteId, c);
      if (dependia && !livre) throw new Recusa('A isenção desta conta não cobre a mudança, e o acesso seria cortado. A equipe do Raio-X Predial precisa ampliar a isenção antes.', 409);
      const car = await carrinhoDe(clienteId, c);
      if (!livre && car.valor > 0 && car.valor < MINIMO) throw new Recusa(ABAIXO_DO_MINIMO, 409);
      if (!p) return r;
      if (livre) {
        if (!encerrar) throw new Recusa('Este cliente tem uma assinatura em andamento. Com a isenção, ela é cancelada na WL Central.', 409, { encerra: true });
        if (!p.codigo) throw new Recusa('Há uma assinatura esperando a resposta do pagamento. Tente de novo em instantes.', 409);
        nova = { referencia: p.referencia, desconto: Number(p.desconto), venda: await pedir(x => x.cancelar(p.codigo)) };
        return r;
      }
      if (!car.itens.length) throw new Recusa('A assinatura precisa de pelo menos uma torre. Para encerrar, cancele a assinatura.', 409);
      const igual = JSON.stringify(JSON.parse(p.itens).map(i => [i.produto, i.quantidade])) === JSON.stringify(car.itens.map(i => [i.produto, i.quantidade])) && Number(p.valor) === car.valor;
      if (igual) return r;
      if (!p.codigo) throw new Recusa('Há uma assinatura esperando a resposta do pagamento. Tente de novo em instantes.', 409);
      nova = { referencia: p.referencia, desconto: car.desconto, venda: await pedir(x => x.alterar(p.codigo, { itens: car.itens, desconto: car.desconto })) };
      return r;
    });
    if (nova) {
      await pool.query('UPDATE pedidos SET desconto = ? WHERE referencia = ?', [nova.desconto, nova.referencia]);
      await gravarResposta(clienteId, nova.venda);
    }
    return r;
  });
}
export const mudarTorres = (clienteId, mudar) => mudarCobranca(clienteId, mudar, { manterIsencao: true });

/* ---------- cortesias: desconto ou isenção dados pela administração ---------- */
/* Dia do próximo vencimento: o da cobrança em aberto ou, com tudo pago, o fim do período pago. */
export const proximaCobranca = p => p && !ENCERRADAS.includes(p.situacao) ? p.vencimento ?? p.acesso_ate : null;
export const conceder = (d, encerrar) => mudarCobranca(d.cliente_id, async c => {
  const prox = proximaCobranca(await emAndamento(d.cliente_id, c));
  if (d.percentual < 100 && d.fim && prox && prox > d.fim) throw new Recusa(`A próxima cobrança deste cliente vence em ${prox.split('-').reverse().join('/')}, depois do fim deste prazo. Escolha um prazo maior.`, 409);
  await c.query('INSERT INTO cortesias SET ?', [d]);
}, { encerrar });
export const encerrarCortesia = x => mudarCobranca(x.cliente_id, c => c.query('UPDATE cortesias SET encerrada_em = ? WHERE id = ? AND encerrada_em IS NULL', [agora(), x.id]));
/* O prazo acabou: a assinatura volta ao valor normal na central. Se ela não responder, tenta de novo na próxima hora. */
export async function acertarCortesias() {
  if (!central) return;
  for (const { cliente_id: id } of await linhas('SELECT DISTINCT p.cliente_id FROM pedidos p JOIN cortesias k ON k.cliente_id = p.cliente_id WHERE p.codigo IS NOT NULL AND p.situacao NOT IN (?)', [ENCERRADAS])) {
    try { await mudarCobranca(id, () => {}); } catch (e) { console.error('cortesias', e.message); }
  }
}

/* ---------- cancelar e reembolsar ---------- */
export async function cancelar(p) {
  if (!p.codigo) throw new Recusa('Este pedido ainda não chegou à central. Tente de novo em instantes.', 409);
  await umPedidoPorVez(p.cliente_id, async () => gravarResposta(p.cliente_id, await pedir(c => c.cancelar(p.codigo))));
}
export async function reembolsar(p, daAdministracao = false) {
  if (!p.codigo || !p.pago_em) throw new Recusa('Só dá para reembolsar uma cobrança paga.', 409);
  if (!podeReembolsar(p)) throw new Recusa(daAdministracao ? 'O site só estorna até 7 dias depois do primeiro pagamento. Para este caso, use a WL Central.' : 'O reembolso pelo site vale até 7 dias depois do primeiro pagamento. Fale com a equipe pelo e-mail de contato.', 409);
  await umPedidoPorVez(p.cliente_id, async () => gravarResposta(p.cliente_id, await pedir(c => c.estornar(p.codigo))));
}

/* Regra do contrato: com 30 dias de atraso, a assinatura é cancelada. Antes de cancelar, confere de novo na central. Nenhum dado é apagado. */
export const DIAS_CANCELAR = 30;
async function cancelarAtrasadas() {
  let falhas = 0;
  for (const { referencia } of await linhas('SELECT referencia FROM pedidos WHERE codigo IS NOT NULL AND atraso_desde <= ? AND situacao NOT IN (?)', [hoje(-DIAS_CANCELAR), ENCERRADAS])) {
    const ler = () => uma('SELECT * FROM pedidos WHERE referencia = ?', [referencia]);
    try {
      await conferirPedido(await ler());
      const p = await ler();
      if (!p.atraso_desde || p.atraso_desde > hoje(-DIAS_CANCELAR) || ENCERRADAS.includes(p.situacao)) continue;
      await cancelar(p);
      await registrar({ nome: 'Sistema', cliente_id: p.cliente_id }, `Assinatura cancelada: ${DIAS_CANCELAR} dias de atraso (${p.referencia})`);
    } catch (e) { falhas++; console.error('cancelamento por atraso', e.message); }
  }
  return falhas;
}

/* ---------- rede de segurança ---------- */
const PARA_CONFERIR = `(acesso = 1 OR (situacao IN ('aguardando','aberta') AND criado_em > ?) OR situacao IN ('teste','ativa','vencida','atrasada','devolvendo','contestada'))`;
async function conferirLista(lista) {
  let falhas = 0;
  for (const p of lista) { try { await conferirPedido(p); } catch (e) { falhas++; console.error('conferência diária', e.message); } }
  return falhas;
}
export async function conferenciaDiaria() {
  if (!central) return;
  await pool.query("INSERT IGNORE INTO ajustes (nome, valor) VALUES ('ultima_conferencia', '')");
  const [r] = await pool.query("UPDATE ajustes SET valor = ? WHERE nome = 'ultima_conferencia' AND valor <> ?", [hoje(), hoje()]);
  if (!r.affectedRows) return;
  const falhas = await conferirLista(await linhas(`SELECT * FROM pedidos WHERE ${PARA_CONFERIR}`, [agora(-40 * 864e5)])) + await cancelarAtrasadas();
  if (falhas) await pool.query("UPDATE ajustes SET valor = '' WHERE nome = 'ultima_conferencia'");
}
/* Quando a pessoa entra: confere o que não foi conferido nas últimas 24 horas. */
export async function conferirCliente(clienteId, forcar = false) {
  if (!central || !clienteId) return;
  const l = await linhas(`SELECT * FROM pedidos WHERE cliente_id = ? AND ${PARA_CONFERIR}${forcar ? '' : ' AND (conferido_em IS NULL OR conferido_em < ?)'}`, [clienteId, agora(-40 * 864e5), ...(forcar ? [] : [agora(-864e5)])]);
  return conferirLista(l);
}

export async function enviarProdutos() { return pedir(c => c.enviarProdutos(listaDeProdutos())); }
export const testarLigacao = () => pedir(c => c.ping());
export const listarNaCentral = f => pedir(c => c.listar(f));
export const resumoNaCentral = mes => pedir(c => c.resumo(mes));
