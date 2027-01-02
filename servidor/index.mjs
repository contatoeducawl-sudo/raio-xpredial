/* Servidor do Raio-X Predial: site, login, dados dos prédios, assinatura e Financeiro. */
import http from 'node:http';
import path from 'node:path';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { gzipSync } from 'node:zlib';
import { config, conferirConfig, RAIZ } from './config.mjs';
import { agora, criarTabelas, hoje, linhas, pool, registrar, transacao, uma } from './banco.mjs';
import { abrirSessao, celular, codigoPredio, conferirSenha, documentoOk, emailOk, embaralharSenha, exigirSenha, fecharSessao, idOk, ipDe, lerSessao, limitar, minimoDe, novoId, Recusa, senhaAntiga, txt, zerarLimite } from './seguranca.mjs';
import { codigosReserva, conferirSegundaEtapa, novoSegredo, passoDoCodigo, SEM_DUAS_ETAPAS } from './duas-etapas.mjs';
import { conferirCodigo, pedeCodigo, pedirCodigo } from './codigo-email.mjs';
import * as cobranca from './cobranca.mjs';
import { avisarPagamentos, diaDaExclusao, modelosDe, rotinaDeEncerramento } from './encerramento.mjs';
import { cartilhaPara, conteudo, receber, usarPasta } from './cartilha.mjs';
import { arquivoDe, gerar, nomeDoPeriodo, periodoInteiro, reenviar, rotinaDeRelatorios, segundaDe } from './relatorios.mjs';
import { avisar, conferirCorreio, mandar, mandarTeste, ligado as emailLigado } from './correio.mjs';
import { DESCONTO_DEMAIS, DIAS_TESTE, FAIXAS, montarCarrinho } from './produtos.mjs';
import { dadosIniciais, gravarAlteracoes, gravarReclamacao, gravarTorres, lerJson, lerReclamacao, lerTorres, montarPredio, paraZelador, recebeReclamacao, retratoPublico } from './predios.mjs';
import { devolverPredio, DIAS_COPIA, fotosDoMes, listarCopias, mesesDeFotos, paraBaixar, prediosDaCopia, rotinaDeCopias } from './copias.mjs';
import { guardarArquivo, lerArquivo, prepararPasta } from './arquivos.mjs';

const FUNCOES = { sindico: 'sindico', subsindico: 'sindico', conselheiro: 'sindico', administradora: 'sindico', zelador: 'zelador', auxiliar: 'zelador' };
const TIPOS_CLIENTE = ['Administradora', 'Condomínio direto'];
/* Só rodam os scripts que saíram deste servidor. Os que ficam dentro da página entram pela impressão digital (sha256), calculada ao ligar:
   um script colado por alguém em um campo de texto não tem a impressão certa e o navegador se recusa a executar. */
let CSP = '';
const montarCSP = impressoes => `default-src 'self'; script-src 'self' ${impressoes.map(h => `'sha256-${h}'`).join(' ')}; script-src-attr 'none'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'self' mailto:; frame-ancestors 'none'`;

/* ---------- respostas ---------- */
function enviar(req, res, status, corpo, tipo = 'application/json; charset=utf-8', cab = {}) {
  let b = Buffer.isBuffer(corpo) ? corpo : Buffer.from(typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
  const h = { 'Content-Type': tipo, 'Cache-Control': 'no-store', ...cab };
  if (b.length > 1400 && /json|html|javascript|text/.test(tipo) && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) { b = gzipSync(b); h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding'; }
  res.writeHead(status, { ...h, 'Content-Length': b.length });
  res.end(req.method === 'HEAD' ? undefined : b);
}
async function lerCorpo(req, max) {
  if (Number(req.headers['content-length']) > max) throw new Recusa('Envio grande demais.', 413);
  const partes = []; let n = 0;
  for await (const p of req) { n += p.length; if (n > max) throw new Recusa('Envio grande demais.', 413); partes.push(p); }
  return Buffer.concat(partes).toString('utf8');
}

/* ---------- site ---------- */
let pagina = '', termos = '', contrato = '';
/* O visitante recebe o código sem comentários e com os nomes internos trocados por letras. Não impede a cópia, mas a deixa sem serventia para quem quiser continuar o programa.
   Se algo der errado aqui, vai a página original: o site nunca deixa de abrir por isso. */
async function enxugarPagina(t) {
  try {
    const { minify } = await import('terser'), partes = t.split(/(<script>[\s\S]*?<\/script>)/);
    for (let i = 1; i < partes.length; i += 2) {
      const { code } = await minify(partes[i].slice(8, -9), { compress: false, mangle: true, format: { comments: false, inline_script: true } });
      if (!code) throw new Error('vazio');
      partes[i] = `<script>${code}</script>`;
    }
    return partes.map((x, i) => i % 2 ? x : x.replace(/<!--(?!\[)[\s\S]*?-->/g, '').replace(/<style>[\s\S]*?<\/style>/g, s => s.replace(/\/\*[\s\S]*?\*\//g, ''))).join('');
  } catch (e) { console.error('página sem enxugar:', e.message); return t; }
}
async function prepararPagina() {
  const t = await readFile(path.join(RAIZ, 'index.html'), 'utf8');
  const i = t.indexOf("termos:['"), f = t.indexOf('`]', i);
  if (i < 0 || f < 0) throw new Error('Termos de uso não encontrados no index.html');
  termos = t.slice(i, f).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  contrato = /const CONTRATO=`([^`]+)`/.exec(t)?.[1].replace(/\r\n?/g, '\n') ?? '';
  if (contrato.length < 5000) throw new Error('Contrato de adesão não encontrado no index.html');
  const cfg = { cobranca: cobranca.aberta() ? 'central' : 'fechada', dias_teste: DIAS_TESTE, faixas: FAIXAS.map(x => [Number.isFinite(x.ate) ? x.ate : 1e9, x.valor, x.rotulo]), desconto: DESCONTO_DEMAIS, casa: new URL(config.site).hostname };
  const t2 = await enxugarPagina(t);
  CSP = montarCSP([...t2.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')));
  pagina = t2.replace('<head>', `<!-- Raio-X Predial. Software, textos e catálogo de WL Educação, Tecnologia e Inovação Ltda. Todos os direitos reservados. Cópia e reprodução proibidas (Leis 9.609/98 e 9.610/98). -->\n<head>\n<meta name="rx-servidor" content="${JSON.stringify(cfg).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`);
}
const MIMES = { '.jpg': 'image/jpeg', '.png': 'image/png', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml; charset=utf-8' };
/* Programas que baixam sites inteiros e robôs que levam o conteúdo para treinar inteligência artificial. Quem se disfarça passa; os que se identificam ficam de fora. Buscadores e a prévia do link seguem liberados. */
const COPIADORES = /httrack|webcopier|webcopy|sitesucker|teleport|webzip|webreaper|offline explorer|web ?downloader|webstripper|wget|scrapy|gptbot|claudebot|ccbot|bytespider|amazonbot|google-extended|perplexitybot|meta-externalagent|omgili|diffbot|imagesiftbot/i;
const ROBOS = `User-agent: *\nDisallow: /api/\nDisallow: /vendor/\n\n${['HTTrack', 'WebCopier', 'SiteSucker', 'Teleport', 'WebZIP', 'Wget', 'Scrapy', 'GPTBot', 'ClaudeBot', 'CCBot', 'Bytespider', 'Amazonbot', 'Google-Extended', 'Applebot-Extended', 'PerplexityBot', 'meta-externalagent', 'Diffbot'].map(r => 'User-agent: ' + r).join('\n')}\nDisallow: /\n`;
/* Atalhos na tela do celular. Cada endereço é a mesma página com nome, figurinha e manifesto próprios; o manifesto diz ao celular onde abrir. O p guarda só o código público do painel do morador (ou a entrada da dona). */
const ATALHOS = { administrador: ['Raio-X Administrador', 'Raio-X Adm', '#0d2236'], zelador: ['Raio-X Zelador', 'Raio-X Zelador', '#ffe600'], morador: ['Raio-X Morador', 'Raio-X Morador', '#ffffff'] };
const extraDoAtalho = (k, url) => { const v = url.searchParams.get('p') ?? ''; return (k === 'morador' && /^[a-z0-9]{16,40}$/.test(v)) || (k === 'administrador' && v === 'plataforma') ? '?p=' + v : ''; };
const paginaDoAtalho = (k, x) => pagina.replace(/<title>[^<]*<\/title>/, `<title>${ATALHOS[k][0]}</title>`)
  .replace('<link rel="apple-touch-icon" href="img/icon.png">', `<link rel="apple-touch-icon" href="/img/atalho-${k}-180.png"><link rel="manifest" href="/atalho-${k}.webmanifest${x}"><meta name="apple-mobile-web-app-title" content="${ATALHOS[k][1]}"><meta name="robots" content="noindex">`);
const manifesto = (k, x) => JSON.stringify({ id: '/' + k, name: ATALHOS[k][0], short_name: ATALHOS[k][1], description: 'Atalho para o Raio-X Predial', lang: 'pt-BR', start_url: '/' + k + x, scope: '/' + k, display: 'standalone', background_color: ATALHOS[k][2], theme_color: '#0d2236',
  icons: [['192', '192x192', 'any'], ['512', '512x512', 'any'], ['cheio', '512x512', 'maskable']].map(([a, sizes, purpose]) => ({ src: `/img/atalho-${k}-${a}.png`, sizes, type: 'image/png', purpose })) });
async function estatico(req, res, url) {
  const p = url.pathname;
  if (p === '/robots.txt') return enviar(req, res, 200, ROBOS, 'text/plain; charset=utf-8', { 'Cache-Control': 'public, max-age=86400' });
  if (COPIADORES.test(req.headers['user-agent'] ?? '')) return enviar(req, res, 403, 'A cópia deste site não é autorizada.', 'text/plain; charset=utf-8');
  if (p === '/' || p === '/index.html') return enviar(req, res, 200, pagina, 'text/html; charset=utf-8', { 'Cache-Control': 'no-cache' });
  const at = /^\/(?:(administrador|zelador|morador)(\/?)|atalho-(administrador|zelador|morador)\.webmanifest)$/.exec(p);
  if (at) {
    const k = at[1] ?? at[3], x = extraDoAtalho(k, url);
    if (at[3]) return enviar(req, res, 200, manifesto(k, x), 'application/manifest+json; charset=utf-8', { 'Cache-Control': 'no-cache' });
    if (at[2]) { res.writeHead(302, { Location: '/' + k + x, 'Cache-Control': 'no-store' }); return res.end(); }
    return enviar(req, res, 200, paginaDoAtalho(k, x), 'text/html; charset=utf-8', { 'Cache-Control': 'no-cache' });
  }
  if (p === '/exemplo-relatorio-assembleia.pdf') return enviar(req, res, 200, await readFile(path.join(RAIZ, p)), 'application/pdf', { 'Cache-Control': 'public, max-age=86400' });
  if (p === '/obrigado') { res.writeHead(302, { Location: '/#obrigado', 'Cache-Control': 'no-store' }); return res.end(); }
  if (/^\/(img|vendor)\/[\w-]+(\.[\w-]+)*\.(jpg|png|js|svg)$/.test(p)) {
    try { return enviar(req, res, 200, await readFile(path.join(RAIZ, p)), MIMES[path.extname(p)], { 'Cache-Control': 'public, max-age=86400' }); } catch { /* não existe */ }
  }
  enviar(req, res, 404, 'Página não encontrada.', 'text/plain; charset=utf-8');
}

/* ---------- quem pode o quê (sempre conferido aqui, nunca no navegador) ---------- */
const soAdmin = u => { if (u?.perfil !== 'admin') throw new Recusa('Acesso restrito.', 403); };
const clienteDe = id => uma('SELECT * FROM clientes WHERE id = ? AND removido_em IS NULL', [id]);
/* Quem cuida da assinatura: a administradora, ou o síndico do condomínio que contrata direto. */
const cuidaDaAssinatura = (u, cli) => !!cli && (u.perfil === 'adm' || (u.perfil === 'sindico' && ['sindico', 'subsindico'].includes(u.funcao) && cli.tipo === 'Condomínio direto'));
async function exigirResponsavel(u) {
  const cli = u?.cliente_id && await clienteDe(u.cliente_id);
  if (!cuidaDaAssinatura(u, cli)) throw new Recusa('Só o responsável pela assinatura pode fazer isso.', 403);
  return cli;
}
async function predioDe(u, id) {
  const p = idOk(id) && await uma('SELECT * FROM predios WHERE id = ? AND removido_em IS NULL', [id]);
  if (!p || !(u.perfil === 'admin' || (u.perfil === 'adm' ? p.cliente_id === u.cliente_id : p.id === u.predio_id))) throw new Recusa('Prédio não encontrado.', 404);
  return p;
}
async function exigirAcesso(u) {
  if (u.perfil !== 'admin' && !await cobranca.temAcesso(u.cliente_id)) throw new Recusa('Acesso suspenso.', 402);
}
async function cuidaDePessoas(u, predioId) {
  const p = await predioDe(u, predioId);
  if (!(u.perfil === 'admin' || u.perfil === 'adm' || (u.perfil === 'sindico' && ['sindico', 'subsindico'].includes(u.funcao)))) throw new Recusa('Só o síndico ou a administração cuida dos acessos.', 403);
  await exigirAcesso(u);
  return p;
}

/* ---------- montagem do que a tela recebe ---------- */
const ST = { teste: 'Teste', ativa: 'Ativa', paga: 'Ativa', atrasada: 'Em atraso', vencida: 'Em atraso', aguardando: 'Aguardando pagamento', cancelada: 'Cancelada' };
/* O e-mail só vai para quem cuida dos acessos. A tela de entrada, que é aberta, nunca o recebe. */
const pessoasDe = async (id, comEmail = false) => (await linhas(`SELECT id, nome, funcao AS papel${comEmail ? ", IF(perfil = 'zelador', COALESCE(email, ''), '') AS email" : ''} FROM usuarios WHERE predio_id = ? AND removido_em IS NULL ORDER BY perfil = 'zelador', criado_em`, [id]));
async function clienteParaTela(cli, completo) {
  const p = await cobranca.assinaturaAtual(cli.id), acesso = await cobranca.temAcesso(cli.id), isento = await cobranca.isento(cli.id);
  const st = isento ? (completo ? 'Isento' : 'Ativa') : p ? (acesso ? ST[p.situacao] ?? p.situacao : 'Suspensa') : 'Sem assinatura';
  if (!completo) return { id: cli.id, tipo: cli.tipo, nome: cli.nome, st, acesso };
  const r = { id: cli.id, tipo: cli.tipo, nome: cli.nome, resp: cli.resp, plano: p ? 'Assinatura mensal por torre' : '', valor: p && !['cancelada', 'estornada'].includes(p.situacao) ? Number(p.valor) : '',
    venc: p?.vencimento ?? '', st, acesso };
  Object.assign(r, { cnpj: cli.doc_final ? 'final ' + cli.doc_final : '', email: cli.email, tel: cli.tel, div: cli.divulgar ? 'sim' : '', nsite: cli.nome_site, logo: cli.logo ? 'api/logo/' + cli.logo : '', aceite: cli.aceite ? JSON.parse(cli.aceite) : null });
  if (cli.fim_em && !acesso) Object.assign(r, { fim: cli.fim_em, exclui: await diaDaExclusao(cli), copia: cli.copia_em ?? '', email_ligado: emailLigado() });
  return r;
}
async function sessaoParaTela(u) {
  if (!u) return null;
  const p = u.predio_id && await uma('SELECT nome FROM predios WHERE id = ?', [u.predio_id]);
  const cli = u.cliente_id && await clienteDe(u.cliente_id);
  return { p: u.perfil, uid: u.id, cid: u.cliente_id ?? '', bid: u.predio_id ?? '', nome: u.nome, funcao: u.funcao, resp: cuidaDaAssinatura(u, cli),
    duas: !!u.duas_etapas, cod: pedeCodigo(u), label: u.perfil === 'admin' ? 'Administrador geral' : u.perfil === 'adm' ? cli.nome : `${u.nome} · ${p.nome}` };
}
async function predioParaTela(u, p) {
  const cli = await clienteDe(p.cliente_id), s = await clienteParaTela(cli, false);
  return telaDoPredio(u, p, s.st);
}
async function telaDoPredio(u, p, situacao) {
  const b = await montarPredio(p, { pessoas: u.perfil === 'zelador' ? [] : await pessoasDe(p.id, true), situacao });
  return u.perfil === 'zelador' ? paraZelador(b) : b;
}
const prediosDe = u => u.perfil === 'admin' ? linhas('SELECT * FROM predios WHERE removido_em IS NULL ORDER BY criado_em')
  : u.perfil === 'adm' ? linhas('SELECT * FROM predios WHERE cliente_id = ? AND removido_em IS NULL ORDER BY criado_em', [u.cliente_id])
    : linhas('SELECT * FROM predios WHERE id = ? AND removido_em IS NULL', [u.predio_id]);
async function estado(u) {
  if (!u) return { sess: null };
  const sess = await sessaoParaTela(u), adm = u.perfil === 'admin';
  const clis = adm ? await linhas('SELECT * FROM clientes WHERE removido_em IS NULL ORDER BY criado_em') : [await clienteDe(u.cliente_id)];
  const clientes = await Promise.all(clis.map(c => clienteParaTela(c, adm || sess.resp)));
  const acesso = adm || clientes[0].acesso;
  const st = new Map(clientes.map(c => [c.id, c.st]));
  const predios = acesso ? await Promise.all((await prediosDe(u)).map(p => telaDoPredio(u, p, st.get(p.cliente_id)))) : [];
  const log = adm ? (await linhas('SELECT r.em, r.usuario, r.acao, r.ip, p.nome FROM registros r LEFT JOIN predios p ON p.id = r.predio_id ORDER BY r.id DESC LIMIT 150')).reverse()
    .map(r => ({ t: new Date(r.em.replace(' ', 'T') + 'Z').toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }), u: r.usuario, b: r.nome ?? '', a: r.acao, ip: r.ip ?? '' })) : [];
  return { sess, acesso, clientes, predios, log };
}
async function assinaturaParaTela(cli) {
  const p = await cobranca.assinaturaAtual(cli.id), l = await linhas("SELECT * FROM pedidos WHERE cliente_id = ? AND situacao <> 'recusada' ORDER BY criado_em DESC", [cli.id]);
  const torres = await cobranca.torresCobradas(cli.id), car = montarCarrinho(torres, await cobranca.cortesiasAtivas(cli.id));
  const usou = l.some(x => x.teste_ate), isento = await cobranca.isento(cli.id);
  const cortesias = (await cobranca.cortesiasAtivas(cli.id)).map(c => ({ predio_id: c.predio_id, torre_id: c.torre_id, percentual: c.percentual, fim: c.fim }));
  const fim = isento ? null : (await uma('SELECT MAX(COALESCE(DATE(encerrada_em), fim)) AS dia FROM cortesias WHERE cliente_id = ? AND percentual = 100 AND (encerrada_em IS NOT NULL OR fim < ?)', [cli.id, hoje()])).dia;
  return { cobranca: cobranca.aberta() ? 'central' : 'fechada', acesso: await cobranca.temAcesso(cli.id), atual: p && cobranca.retratoPedido(p), pedidos: l.map(cobranca.retratoPedido), carrinho: car, isento, isencao_fim: fim, cortesias, dias_teste: usou ? 0 : DIAS_TESTE,
    torres: torres.map(t => ({ predio_id: t.predio_id, predio: t.predio, id: t.id, nome: t.nome, unid: t.unidades, pav: t.pavimentos, valor: montarCarrinho([t]).subtotal })) };
}

/* ---------- criação ---------- */
async function criarPredio(c, clienteId, dados, torres, { id = novoId(), liberado }) {
  const d = dadosIniciais(dados), nome = txt(d.nome);
  if (!nome) throw new Recusa('Informe o nome do prédio.');
  d.nome = nome; delete d.pub;
  await c.query('INSERT INTO predios (id, cliente_id, codigo, nome, dados, liberado_em, criado_em) VALUES (?,?,?,?,?,?,?)', [id, clienteId, codigoPredio(), nome, JSON.stringify(d), liberado ? agora() : null, agora()]);
  await gravarTorres(id, torres, c);
  return id;
}
async function criarUsuario(c, { perfil, funcao = '', clienteId, predioId = null, nome, email = null, senha }) {
  const id = novoId();
  try { await c.query('INSERT INTO usuarios (id, perfil, funcao, cliente_id, predio_id, nome, email, senha, criado_em) VALUES (?,?,?,?,?,?,?,?,?)', [id, perfil, funcao, clienteId, predioId, nome, email, senha, agora()]); }
  catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new Recusa('Este e-mail já tem uma conta. Entre com ela para continuar.', 409, { existe: true }); throw e; }
  return id;
}
/* O CPF de quem aceita entra só mascarado, com os 2 últimos números. */
function montarAceite(cli, a, req) {
  const nome = txt(a?.nome), cpf = String(a?.cpf ?? '').replace(/\D/g, '');
  if (nome.split(' ').length < 2) throw new Recusa('Informe o nome completo de quem aceita o contrato.');
  if (cpf.length !== 11 || !documentoOk(cpf)) throw new Recusa('CPF de quem aceita o contrato inválido.', 422);
  if (a.ok !== true) throw new Recusa('É preciso ler e aceitar o contrato de adesão.');
  const dia = Number(a.dia), end = txt(a.end);
  if (!Number.isInteger(dia) || dia < 1 || dia > 28) throw new Recusa('Escolha o dia de vencimento, de 1 a 28.');
  if (end.length < 5) throw new Recusa('Informe o endereço do contratante.');
  const em = new Date().toISOString(), masc = `***.***.***-${cpf.slice(-2)}`;
  return JSON.stringify({ nome, cpf: masc, cargo: txt(a.cargo, 80), email: cli.email, prazo: 1, ini: hoje(), fim: hoje(30), data: em, ver: '2.3', ua: txt(req.headers['user-agent'], 200),
    hash: createHash('sha256').update([contrato, termos, cli.id, nome, masc, em, dia, end].join('|')).digest('hex'), dia, end });
}
/* Depois da compra: completa o quadro-resumo com o que foi contratado e manda a cópia por e-mail. Vale o que estava combinado na hora do aceite, uma vez só. */
async function fecharContrato(clienteId, p, documento) {
  const cli = await clienteDe(clienteId), a = cli?.aceite && JSON.parse(cli.aceite);
  if (!a || a.q || !p.codigo) return;
  a.q = { end: a.end, tel: cli.tel, dia: a.dia, torres: (await cobranca.torresCobradas(clienteId)).map(t => ({ predio: t.predio, nome: t.nome, unid: t.unidades })), valor: Number(p.valor), forma: p.forma, venc: p.vencimento, teste: p.teste_ate };
  await pool.query('UPDATE clientes SET aceite = ? WHERE id = ?', [JSON.stringify(a), clienteId]);
  const br = d => d ? d.split('-').reverse().join('/') : '—', reais = Number(p.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const quadro = [['Contratante', cli.nome], ['CNPJ ou CPF', String(documento)], ['Endereço', a.end], ['Representante', `${a.nome}${a.cargo ? ', ' + a.cargo : ''}, CPF ${a.cpf}`], ['Torres', a.q.torres.map(t => `${t.predio}, ${t.nome}: ${t.unid} unidades`).join('; ')], ['Mensalidade', reais], ['Primeiro vencimento', br(p.vencimento)], ['Dia de vencimento', `dia ${a.dia}`], ['Data do aceite', new Date(a.data).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })], ['Código de verificação', a.hash]].map(l => l.join(': ')).join('\n');
  avisar(clienteId, 'contrato:' + a.hash.slice(0, 40), cli.email, 'Seu contrato com o Raio-X Predial', `Olá, ${a.nome}.\n\nEsta é a cópia do contrato que você aceitou. O PDF em papel timbrado pode ser baixado em "Minha assinatura".\n\nQUADRO-RESUMO\nContratada: WL Educação, Tecnologia e Inovação Ltda, CNPJ 70.294.051/0001-59, Rua Bolívia, 88, Jardim América, Tupã/SP, CEP 17605-310\n${quadro}\n\n${contrato.replace(/\*\*/g, '').replace(/^# (.+)$/gm, (_, t) => '\n' + t.toUpperCase()).replace(/^\| /gm, '  ')}`).catch(e => console.error('cópia do contrato', e.message));
}

/* ---------- rotas ---------- */
const rotas = [];
const rota = (metodo, caminho, fn, op = {}) => rotas.push({ metodo, re: new RegExp('^' + caminho.replace(/:(\w+)/g, '(?<$1>[\\w-]{1,64})') + '$'), fn, publico: !!op.publico, max: op.max ?? 2e5 });
const pub = { publico: true };

rota('GET', '/api/estado', ({ u }) => { if (u) cobranca.conferirCliente(u.cliente_id).catch(e => console.error('conferência', e.message)); return estado(u); }, pub);
rota('GET', '/api/versoes', async ({ u }) => { await exigirAcesso(u); return Object.fromEntries((await prediosDe(u)).map(p => [p.id, p.versao])); });
rota('GET', '/api/divulgar', async () => (await linhas('SELECT nome, nome_site, logo FROM clientes WHERE divulgar = 1 AND removido_em IS NULL')).map(c => ({ nome: c.nome_site || c.nome, logo: c.logo ? 'api/logo/' + c.logo : '' })), pub);
const predioAberto = async tk => {
  const p = await uma('SELECT * FROM predios WHERE token_publico = ? AND removido_em IS NULL', [tk]);
  if (!p || !await cobranca.temAcesso(p.cliente_id)) throw new Recusa('Página indisponível.', 404);
  return p;
};
rota('GET', '/api/condomino/:tk', async ({ q }) => retratoPublico(await predioAberto(q.tk)), pub);
/* Reclamação pelo QR Code, sem senha. Limites: por endereço de internet (o prédio todo pode usar o mesmo wi-fi) e por prédio. */
rota('POST', '/api/condomino/:tk/reclamacao', async ({ q, b, req }) => {
  limitar('recl:' + ipDe(req), 10, 15);
  const p = await predioAberto(q.tk);
  if (!recebeReclamacao(p)) throw new Recusa('Este condomínio não recebe reclamações por aqui. Fale direto com a administração.', 403);
  limitar('reclp:' + p.id, 60, 60);
  const r = lerReclamacao(b), quem = { id: 'morador', nome: 'Morador (QR Code)', cliente_id: p.cliente_id }, fotos = [];
  const envio = (Array.isArray(b.fotos) ? b.fotos : []).slice(0, 2);
  for (const f of envio) if (typeof f !== 'string' || !f.startsWith('data:image/jpeg;base64,') || f.length > 6e5) throw new Recusa('Não foi possível usar esta foto. Tire outra ou envie sem foto.');
  for (const f of envio) fotos.push('api/arquivos/' + await guardarArquivo(quem, p.cliente_id, p.id, f));
  const cli = await clienteDe(p.cliente_id), prot = codigoPredio().slice(0, 6);
  const { ch, nome, emails } = await gravarReclamacao(p.id, r, { id: novoId(), prot, fotos, administradora: cli.tipo === 'Administradora' ? cli.nome : '' });
  await registrar({ ...quem, id: null }, `Reclamação ${prot} recebida pelo QR Code`, p.id);
  /* O e-mail não leva o nome nem o contato do morador: isso fica só no painel. Endereço de site escrito por quem está de fora não vira link. */
  const semLink = s => s.replace(/https?:\/\//gi, '');
  for (const [i, para] of (emails?.length ? emails : emails ? [cli.email] : []).entries()) avisar(p.cliente_id, `reclamacao:${ch.id}:${i}`, para, `Reclamação de morador: ${nome}`, `Um morador do ${nome} enviou uma reclamação pelo QR Code.\n\n${semLink(ch.titulo)}\nLocal: ${semLink(ch.local)}\nNúmero: ${prot}\n\n${semLink(ch.desc)}\n\nAbrir o chamado: ${config.site}/#admin-chamados`).catch(e => console.error('aviso de reclamação', e.message));
  return { protocolo: prot };
}, { publico: true, max: 1.3e6 });

/* E-mail para o dono da conta quando algo sensível acontece nela. Nunca segura nem derruba a entrada. */
const quando = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const alertar = (u, chave, assunto, texto) => { if (u.email && emailLigado()) avisar(u.cliente_id ?? 'seguranca', 'acesso:' + createHash('sha256').update(u.id + chave).digest('hex').slice(0, 40), u.email, assunto, `${texto}\n\nSe foi você, não precisa fazer nada. Se não foi, troque a sua senha agora, em "Segurança", no topo da plataforma, e responda a este e-mail.`).catch(e => console.error('aviso de segurança', e.message)); };
/* O endereço muda dentro da mesma internet; o começo dele, não. */
const redeDe = ip => { const v4 = /(\d+\.\d+\.\d+)\.\d+$/.exec(ip); return v4 ? v4[1] + '.' : ip.split(':').slice(0, 3).join(':') + ':'; };
async function entradaNova(u, ip, req) {
  if (u.perfil !== 'admin' || !ip) return;
  const antes = await uma("SELECT COUNT(*) AS n, COALESCE(SUM(ip LIKE ?), 0) AS daqui FROM registros WHERE usuario_id = ? AND acao = 'Entrou no sistema'", [redeDe(ip).replace(/[%_\\]/g, '') + '%', u.id]);
  if (!antes.n || Number(antes.daqui)) return;
  alertar(u, 'rede:' + redeDe(ip) + hoje(), 'Nova entrada na administração do Raio-X Predial', `A conta da administração foi aberta em ${quando()} por uma internet que ainda não tinha sido usada.\n\nEndereço: ${ip}\nAparelho: ${txt(req.headers['user-agent'], 160) || 'não informado'}`);
}

/* entrada */
rota('POST', '/api/entrada/predio', async ({ b, req }) => {
  limitar('cod:' + ipDe(req), 30, 15); limitar('cod', 3000, 15);
  const p = await uma('SELECT id, nome FROM predios WHERE codigo = ? AND removido_em IS NULL', [txt(b.codigo, 12).toUpperCase()]);
  if (!p) throw new Recusa('Código do prédio não encontrado. Confira com a administração.', 404);
  return { nome: p.nome, pessoas: (await pessoasDe(p.id)).map(x => ({ ...x, perfil: FUNCOES[x.papel] })) };
}, pub);
rota('POST', '/api/entrar', async ({ b, req, res }) => {
  const perfil = String(b.perfil), email = txt(b.email).toLowerCase(), conta = email || txt(b.pessoa, 32), ip = ipDe(req), alvo = `login:${conta}:${ip}`;
  /* Três travas: por endereço, por conta vinda do mesmo endereço e por conta vinda de qualquer lugar.
     A última é mais larga para ninguém conseguir trancar a conta de outra pessoa com poucas tentativas. */
  limitar('ip:' + ip, 60, 15); limitar(alvo, 8, 15); limitar('conta:' + conta, 40, 15);
  const u = email ? await uma('SELECT * FROM usuarios WHERE email = ? AND perfil = ? AND removido_em IS NULL', [email, perfil])
    : await uma('SELECT u.* FROM usuarios u JOIN predios p ON p.id = u.predio_id WHERE u.id = ? AND p.codigo = ? AND u.perfil = ? AND u.removido_em IS NULL AND p.removido_em IS NULL', [txt(b.pessoa, 32), txt(b.codigo, 12).toUpperCase(), perfil]);
  if (!await conferirSenha(b.senha, u?.senha)) {
    if (u) await registrar(u, 'Tentativa de entrada recusada: senha errada', null, pool, ip);
    throw new Recusa(email ? 'E-mail ou senha incorretos.' : 'Senha incorreta. Peça uma nova senha à administração.', 401);
  }
  if (u.duas_etapas) {
    if (!txt(b.verificacao)) throw new Recusa('Digite o número do seu aplicativo autenticador.', 401, { duas: true });
    if (!await conferirSegundaEtapa(u, b.verificacao)) {
      await registrar(u, 'Tentativa de entrada recusada: número de verificação errado', null, pool, ip);
      throw new Recusa('Número incorreto ou já usado. Espere o próximo número do aplicativo.', 401, { duas: true });
    }
  }
  const porEmail = pedeCodigo(u);
  if (porEmail) {
    const c = txt(b.verificacao, 20);
    const pedir = async (outro, aviso = '') => { const x = await pedirCodigo(u, { ip, outro }); throw new Recusa(aviso || (x.novo ? `Enviamos um código para ${x.para}.` : `O código já foi enviado para ${x.para}. Espere meio minuto para pedir outro.`), 401, { duas: true, email: true, para: x.para, novo: x.novo }); };
    if (!c) { zerarLimite(alvo); await pedir(b.outro === true); }
    const r = await conferirCodigo(u, c);
    if (r !== 'ok') {
      await registrar(u, 'Tentativa de entrada recusada: código do e-mail errado ou vencido', null, pool, ip);
      if (r === 'vencido') throw new Recusa('Este código venceu ou já foi usado. Peça outro código.', 401, { duas: true, email: true });
      throw new Recusa('Código incorreto. Confira os 6 números do e-mail mais recente.', 401, { duas: true, email: true });
    }
  }
  zerarLimite(alvo);
  if (senhaAntiga(u.senha)) await pool.query('UPDATE usuarios SET senha = ? WHERE id = ?', [await embaralharSenha(b.senha), u.id]);
  await abrirSessao(u.id, res);
  /* Com o código por e-mail, a pessoa já foi avisada. */
  if (!porEmail) await entradaNova(u, ip, req).catch(e => console.error('entrada nova', e.message));
  await registrar(u, 'Entrou no sistema', null, pool, ip);
  return { ok: true };
}, pub);
rota('POST', '/api/sair', async ({ u, req, res }) => { if (u) await registrar(u, 'Saiu do sistema', null, pool, ipDe(req)); await fecharSessao(req, res); return { ok: true }; }, pub);
rota('POST', '/api/minha-senha', async ({ u, b, res }) => {
  limitar('senha:' + u.id, 8, 15);
  if (!await conferirSenha(b.atual, u.senha)) throw new Recusa('A senha atual não confere.', 403);
  await pool.query('UPDATE usuarios SET senha = ? WHERE id = ?', [await embaralharSenha(exigirSenha(b.nova, minimoDe(u.perfil))), u.id]);
  await pool.query('DELETE FROM sessoes WHERE usuario_id = ?', [u.id]);
  await abrirSessao(u.id, res);
  await registrar(u, 'Trocou a própria senha');
  alertar(u, 'senha:' + Date.now(), 'Sua senha do Raio-X Predial foi trocada', `A senha da sua conta foi trocada em ${quando()}.`);
  return { ok: true };
});

/* verificação em duas etapas */
rota('POST', '/api/minha-verificacao/preparar', async ({ u, b }) => {
  limitar('senha:' + u.id, 8, 15);
  if (u.duas_etapas) throw new Recusa('A verificação em duas etapas já está ligada.', 409);
  if (!await conferirSenha(b.senha, u.senha)) throw new Recusa('A senha não confere.', 403);
  const s = novoSegredo(), conta = encodeURIComponent('Raio-X Predial:' + (u.email || u.nome));
  await pool.query('UPDATE usuarios SET duas_etapas_nova = ? WHERE id = ?', [s.guardar, u.id]);
  return { chave: s.texto, endereco: `otpauth://totp/${conta}?secret=${s.texto}&issuer=${encodeURIComponent('Raio-X Predial')}` };
});
rota('POST', '/api/minha-verificacao/ligar', async ({ u, b, res }) => {
  limitar('duas:' + u.id, 8, 15);
  if (u.duas_etapas || !u.duas_etapas_nova) throw new Recusa('Comece de novo a verificação em duas etapas.', 409);
  const passo = passoDoCodigo(u.duas_etapas_nova, b.verificacao);
  if (!passo) throw new Recusa('Número incorreto. Confira o aplicativo e a hora do celular.', 403);
  const r = codigosReserva(u.id);
  await pool.query('UPDATE usuarios SET duas_etapas = duas_etapas_nova, duas_etapas_nova = NULL, duas_etapas_passo = ?, duas_etapas_reserva = ? WHERE id = ?', [passo, r.guardar, u.id]);
  await pool.query('DELETE FROM sessoes WHERE usuario_id = ?', [u.id]);
  await abrirSessao(u.id, res);
  await registrar(u, 'Ligou a verificação em duas etapas');
  return { reserva: r.lista };
});
rota('POST', '/api/minha-verificacao/desligar', async ({ u, b }) => {
  limitar('senha:' + u.id, 8, 15);
  if (!u.duas_etapas) return { ok: true };
  if (!await conferirSenha(b.senha, u.senha) || !await conferirSegundaEtapa(u, b.verificacao)) throw new Recusa('A senha ou o número não confere.', 403);
  await pool.query(`UPDATE usuarios SET ${SEM_DUAS_ETAPAS} WHERE id = ?`, [u.id]);
  await registrar(u, 'Desligou a verificação em duas etapas');
  alertar(u, 'duas:' + Date.now(), 'A verificação em duas etapas foi desligada', `A verificação em duas etapas da sua conta foi desligada em ${quando()}.`);
  return { ok: true };
});

/* só o cadastro, sem contrato nem cobrança: o acesso abre quando a administração dá a cortesia ou quando a pessoa assina */
rota('POST', '/api/cadastro', async ({ b, req, res }) => {
  if (!cobranca.aberta()) throw new Recusa(cobranca.FECHADA, 403, { fechada: true });
  const nome = txt(b.nome), resp = txt(b.resp), email = txt(b.email).toLowerCase(), tel = txt(b.tel, 40), senha = exigirSenha(b.senha);
  if (nome.length < 3) throw new Recusa('Informe o nome do condomínio.');
  if (resp.split(' ').length < 2) throw new Recusa('Informe o nome completo do síndico.');
  if (!emailOk(email)) throw new Recusa('E-mail inválido.');
  if (!celular(tel)) throw new Recusa('Informe o celular com DDD.');
  const torres = lerTorres(b.torres), id = novoId();
  limitar('assinar:' + ipDe(req), 20, 60);
  const hash = await embaralharSenha(senha);
  const uid = await transacao(async c => {
    await c.query('INSERT INTO clientes (id, tipo, nome, resp, email, tel, criado_em) VALUES (?,?,?,?,?,?,?)', [id, 'Condomínio direto', nome, resp, email, tel, agora()]);
    const pid = await criarPredio(c, id, { ...b.predio, nome }, torres, { liberado: true });
    return criarUsuario(c, { perfil: 'sindico', funcao: 'sindico', clienteId: id, predioId: pid, nome: resp, email, senha: hash });
  });
  await abrirSessao(uid, res);
  await registrar(await uma('SELECT * FROM usuarios WHERE id = ?', [uid]), 'Fez o cadastro pelo site, sem assinatura');
  return { ok: true };
}, { publico: true, max: 3e6 });

/* assinar pelo site: cria a conta e o pedido; depois chama a central */
rota('POST', '/api/assinar', async ({ b, req, res }) => {
  if (!cobranca.aberta()) throw new Recusa(cobranca.FECHADA, 403, { fechada: true });
  const nome = txt(b.nome), resp = txt(b.resp), email = txt(b.email).toLowerCase(), tel = txt(b.tel, 40), senha = exigirSenha(b.senha);
  if (nome.length < 3) throw new Recusa('Informe o nome do condomínio.');
  if (!emailOk(email)) throw new Recusa('E-mail inválido.');
  if (!celular(tel)) throw new Recusa('Informe o celular com DDD.');
  if (!documentoOk(b.documento)) throw new Recusa('CPF ou CNPJ inválido. Confira os números.', 422);
  const endereco = cobranca.lerEndereco(b);
  const torres = lerTorres(b.torres), cli = { id: novoId(), nome, email, tel, tipo: 'Condomínio direto' };
  const aceite = montarAceite(cli, { ...b.aceite, nome: resp, cargo: 'Síndico' }, req);
  limitar('assinar:' + ipDe(req), 20, 60);
  let u = await uma('SELECT * FROM usuarios WHERE email = ? AND removido_em IS NULL', [email]);
  if (!u) {
    const hash = await embaralharSenha(senha);
    try {
      await transacao(async c => {
        await c.query('INSERT INTO clientes (id, tipo, nome, resp, email, tel, aceite, criado_em) VALUES (?,?,?,?,?,?,?,?)', [cli.id, cli.tipo, nome, resp, email, tel, aceite, agora()]);
        const pid = await criarPredio(c, cli.id, { ...b.predio, nome }, torres, { liberado: true });
        await criarUsuario(c, { perfil: 'sindico', funcao: 'sindico', clienteId: cli.id, predioId: pid, nome: resp, email, senha: hash });
      });
    } catch (e) { if (!e.extra?.existe) throw e; }
    u = await uma('SELECT * FROM usuarios WHERE email = ? AND removido_em IS NULL', [email]);
  }
  /* Segundo clique ou nova tentativa: segue com a mesma conta, desde que a senha seja a dela. */
  limitar(`login:${email}:${ipDe(req)}`, 8, 15); limitar('conta:' + email, 40, 15);
  if (!await conferirSenha(senha, u.senha)) throw new Recusa('Este e-mail já tem uma conta. Entre com ela para continuar.', 409, { existe: true });
  /* Por aqui não se pede o segundo passo: só continua quem acabou de criar a conta. */
  if (u.duas_etapas || pedeCodigo(u) && u.criado_em < agora(-15 * 6e4)) throw new Recusa('Este e-mail já tem uma conta. Entre com ela para continuar.', 409, { existe: true });
  const cliente = await exigirResponsavel(u);
  await abrirSessao(u.id, res);
  zerarLimite(`login:${email}:${ipDe(req)}`);
  try {
    const p = await cobranca.comprar({ usuario: u, cliente, documento: b.documento, endereco, forma: b.forma, chave: b.chave });
    await registrar(u, 'Nova assinatura pelo site'); await fecharContrato(cliente.id, p, b.documento);
    return { conta: true, assinatura: cobranca.retratoPedido(p) };
  } catch (e) { if (e instanceof Recusa) e.extra = { ...e.extra, conta: true }; throw e; }
}, { publico: true, max: 3e6 });

/* assinatura do cliente */
rota('GET', '/api/assinatura', async ({ u }) => assinaturaParaTela(await exigirResponsavel(u)));
rota('POST', '/api/assinatura/comprar', async ({ u, b, req }) => {
  const cli = await exigirResponsavel(u);
  if (!cobranca.aberta()) throw new Recusa(cobranca.FECHADA, 403, { fechada: true });
  const endereco = cobranca.lerEndereco(b);
  if (!celular(cli.tel)) {
    const tel = txt(b.tel, 40);
    if (!celular(tel)) throw new Recusa('Informe o celular com DDD de quem paga.', 400, { celular: true });
    await pool.query('UPDATE clientes SET tel = ? WHERE id = ?', [tel, cli.id]); cli.tel = tel;
  }
  if (!cli.aceite) { cli.aceite = montarAceite(cli, b.aceite, req); await pool.query('UPDATE clientes SET aceite = ? WHERE id = ?', [cli.aceite, cli.id]); }
  const p = await cobranca.comprar({ usuario: u, cliente: cli, documento: b.documento, endereco, forma: b.forma, chave: b.chave });
  await registrar(u, 'Assinou a plataforma'); await fecharContrato(cli.id, p, b.documento);
  return cobranca.retratoPedido(p);
});
rota('POST', '/api/assinatura/conferir', async ({ u }) => {
  if (!u.cliente_id) throw new Recusa('Sem assinatura nesta conta.', 404);
  limitar('conferir:' + u.id, 30, 10);
  const falhas = await cobranca.conferirCliente(u.cliente_id, true);
  const p = await cobranca.assinaturaAtual(u.cliente_id);
  return { acesso: await cobranca.temAcesso(u.cliente_id), situacao: p?.situacao ?? null, conferido: falhas === 0 };
});
const pedidoDoCliente = async (u, ref) => {
  const cli = await exigirResponsavel(u), p = await uma('SELECT * FROM pedidos WHERE referencia = ? AND cliente_id = ?', [ref, cli.id]);
  if (!p) throw new Recusa('Pedido não encontrado.', 404);
  return [cli, p];
};
rota('POST', '/api/assinatura/:ref/cancelar', async ({ u, q }) => { const [cli, p] = await pedidoDoCliente(u, q.ref); await cobranca.cancelar(p); await registrar(u, 'Cancelou a assinatura'); return assinaturaParaTela(cli); });
rota('POST', '/api/assinatura/:ref/reembolsar', async ({ u, q }) => { const [cli, p] = await pedidoDoCliente(u, q.ref); await cobranca.reembolsar(p); await registrar(u, 'Pediu reembolso'); return assinaturaParaTela(cli); });
rota('POST', '/api/predios/:id/torres', async ({ u, q, b }) => {
  const p = await predioDe(u, q.id);
  if (u.perfil !== 'admin') await exigirResponsavel(u);
  const torres = lerTorres(b.torres);
  await cobranca.mudarTorres(p.cliente_id, c => gravarTorres(p.id, torres, c));
  await pool.query('UPDATE predios SET versao = versao + 1 WHERE id = ?', [p.id]);
  await registrar(u, `Mudou as torres: ${torres.map(t => `${t.nome} (${t.unidades})`).join(', ')}`, p.id);
  return { ok: true };
});

/* prédios */
rota('GET', '/api/predios/:id', async ({ u, q, url }) => {
  const p = await predioDe(u, q.id);
  /* Com o acesso suspenso, o responsável ainda pode baixar uma cópia dos próprios dados. */
  if (url.searchParams.has('copia')) { if (u.perfil !== 'admin') await exigirResponsavel(u); } else await exigirAcesso(u);
  return predioParaTela(u, p);
});
function exigirPeriodo(x) {
  const semana = /^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(x) && segundaDe(x) === x;
  if (!semana && !/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(x) || x > hoje()) throw new Recusa('Escolha o período do relatório.');
  return x;
}
/* O mesmo relatório que vai por e-mail, para baixar de novo enquanto os registros estão guardados. */
rota('GET', '/api/predios/:id/relatorio/:periodo', async ({ u, q, url, req, res }) => {
  const p = await predioDe(u, q.id);
  if (u.perfil === 'zelador') throw new Recusa('Os relatórios são da administração.', 403);
  if (u.perfil !== 'admin' && !await cobranca.temAcesso(u.cliente_id)) await exigirResponsavel(u);
  exigirPeriodo(q.periodo);
  limitar('rel:' + u.id, 30, 10);
  const de = u.perfil === 'admin' ? 'WL Educação' : u.perfil === 'adm' ? (await clienteDe(u.cliente_id)).nome : p.nome, quem = u.nome && u.nome !== de ? `${u.nome} (${de})` : de;
  const { pdfs } = await gerar(p, q.periodo, `baixado por ${quem}`), n = Math.min(pdfs.length, Math.max(1, Math.trunc(Number(url.searchParams.get('parte'))) || 1));
  enviar(req, res, 200, pdfs[n - 1], 'application/pdf', { 'Cache-Control': 'private, no-store', 'X-Partes': String(pdfs.length), 'Content-Disposition': `attachment; filename="${arquivoDe(p, q.periodo, n - 1, pdfs.length)}"` });
});
/* Cartilha de configuração: quem usa o painel, com acesso em dia (o teste grátis conta), e a administração do site. */
usarPasta(config.arquivos);
async function aCartilha(u) {
  if (u.perfil === 'zelador') throw new Recusa('A cartilha é da administração.', 403);
  await exigirAcesso(u);
  const c = await conteudo(); if (!c) throw new Recusa('A cartilha volta em instantes.', 503); return c;
}
rota('GET', '/api/cartilha/texto', async ({ u }) => ({ html: (await aCartilha(u)).html }));
rota('GET', '/api/cartilha/img/:nome', async ({ u, q, req, res }) => { const b = (await aCartilha(u)).img.get(q.nome); if (!b) throw new Recusa('Imagem não encontrada.', 404); enviar(req, res, 200, b, 'image/webp', { 'Cache-Control': 'private, max-age=3600' }); });
rota('GET', '/api/cartilha', async ({ u, req, res }) => {
  await aCartilha(u);
  limitar('cartilha:' + u.id, 10, 60);
  const nome = u.nome || (u.cliente_id && (await clienteDe(u.cliente_id))?.nome) || 'WL Educação';
  const pdf = await cartilhaPara({ id: u.id, nome, cortesia: u.perfil !== 'admin' && await cobranca.isento(u.cliente_id) });
  enviar(req, res, 200, pdf, 'application/pdf', { 'Cache-Control': 'private, no-store', 'Content-Disposition': 'attachment; filename="cartilha-raio-x-predial.pdf"' });
});
rota('GET', '/api/meus-predios', async ({ u }) => { await exigirResponsavel(u); return (await prediosDe(u)).map(p => p.id); });
rota('POST', '/api/predios', async ({ u, b }) => {
  const adm = u.perfil === 'admin';
  if (!adm && u.perfil !== 'adm') throw new Recusa('Só a administradora cadastra prédios.', 403);
  await exigirAcesso(u);
  const cli = await clienteDe(adm ? txt(b.cliente, 32) : u.cliente_id);
  if (!cli) throw new Recusa('Escolha o cliente.');
  const torres = lerTorres(b.torres);
  const id = await cobranca.mudarTorres(cli.id, c => criarPredio(c, cli.id, b.predio, torres, { liberado: adm }));
  await registrar(u, `Prédio cadastrado${adm ? '' : ' (aguardando liberação)'}`, id);
  return predioParaTela(u, await predioDe(u, id));
}, { max: 3e6 });
rota('POST', '/api/predios/:id/alteracoes', async ({ u, q, b }) => { await predioDe(u, q.id); await exigirAcesso(u); limitar('alt:' + u.id, 600, 10); return { versao: await gravarAlteracoes(u, q.id, b) }; }, { max: 6e6 });
rota('POST', '/api/predios/:id/liberar', async ({ u, q }) => {
  soAdmin(u); const p = await predioDe(u, q.id);
  await cobranca.mudarTorres(p.cliente_id, c => c.query('UPDATE predios SET liberado_em = COALESCE(liberado_em, ?), versao = versao + 1 WHERE id = ?', [agora(), p.id]));
  await registrar(u, 'Prédio liberado', p.id); return { ok: true };
});
rota('POST', '/api/predios/:id/remover', async ({ u, q }) => {
  soAdmin(u); const p = await predioDe(u, q.id);
  await cobranca.mudarTorres(p.cliente_id, c => c.query('UPDATE predios SET removido_em = ?, token_publico = NULL WHERE id = ?', [agora(), p.id]));
  await registrar(u, 'Prédio retirado da plataforma', p.id); return { ok: true };
});
rota('POST', '/api/registro', async ({ u, b }) => { limitar('reg:' + u.id, 300, 10); if (b.predio) await predioDe(u, b.predio); await registrar(u, txt(b.acao, 300), b.predio || null); return { ok: true }; });

/* pessoas */
/* O zelador pode entrar pelo e-mail dele ou pelo código do prédio. O e-mail é opcional. */
const emailDoZelador = (perfil, v) => {
  const e = txt(v).toLowerCase();
  if (!e) return null;
  if (perfil !== 'zelador') throw new Recusa('O e-mail de entrada aqui é só para o zelador e a equipe dele.');
  if (!emailOk(e)) throw new Recusa('E-mail inválido.');
  return e;
};
const EMAIL_EM_USO = 'Este e-mail já é usado em outro acesso. Use outro ou deixe em branco.';
rota('POST', '/api/predios/:id/pessoas', async ({ u, q, b }) => {
  const p = await cuidaDePessoas(u, q.id), funcao = String(b.papel), nome = txt(b.nome);
  if (!Object.hasOwn(FUNCOES, funcao)) throw new Recusa('Escolha a função.');
  if (!nome) throw new Recusa('Informe o nome.');
  const email = emailDoZelador(FUNCOES[funcao], b.email);
  if (email) limitar('email:' + u.id, 30, 15);
  try { await criarUsuario(pool, { perfil: FUNCOES[funcao], funcao, clienteId: p.cliente_id, predioId: p.id, nome, email, senha: await embaralharSenha(exigirSenha(b.senha)) }); }
  catch (e) { if (e.extra?.existe) throw new Recusa(EMAIL_EM_USO, 409); throw e; }
  await registrar(u, 'Acesso criado para ' + nome, p.id);
  return pessoasDe(p.id, true);
});
const pessoaDe = async (u, id) => {
  const x = await uma('SELECT * FROM usuarios WHERE id = ? AND predio_id IS NOT NULL AND removido_em IS NULL', [id]);
  if (!x) throw new Recusa('Pessoa não encontrada.', 404);
  await cuidaDePessoas(u, x.predio_id);
  return x;
};
rota('POST', '/api/pessoas/:id/email', async ({ u, q, b }) => {
  const x = await pessoaDe(u, q.id);
  if (x.perfil !== 'zelador') throw new Recusa('O e-mail de entrada aqui é só para o zelador e a equipe dele.');
  limitar('email:' + u.id, 30, 15);
  const email = emailDoZelador(x.perfil, b.email);
  try { await pool.query('UPDATE usuarios SET email = ? WHERE id = ?', [email, x.id]); }
  catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new Recusa(EMAIL_EM_USO, 409); throw e; }
  await registrar(u, `${email ? 'Mudou' : 'Tirou'} o e-mail de entrada de ${x.nome}`, x.predio_id);
  return pessoasDe(x.predio_id, true);
});
rota('POST', '/api/pessoas/:id/senha', async ({ u, q, b }) => {
  const x = await pessoaDe(u, q.id);
  /* Quem perdeu o celular pede uma senha nova a quem cuida dos acessos: a segunda etapa sai junto e a pessoa liga de novo. */
  if (x.id === u.id) throw new Recusa('Para trocar a sua própria senha, use "Segurança", no topo da página.', 409);
  await pool.query(`UPDATE usuarios SET senha = ?, ${SEM_DUAS_ETAPAS} WHERE id = ?`, [await embaralharSenha(exigirSenha(b.senha)), x.id]);
  await pool.query('DELETE FROM sessoes WHERE usuario_id = ?', [x.id]);
  await registrar(u, 'Trocou a senha de ' + x.nome, x.predio_id); return { ok: true };
});
rota('POST', '/api/pessoas/:id/remover', async ({ u, q }) => {
  const x = await pessoaDe(u, q.id);
  if (x.id === u.id) throw new Recusa('Você não pode remover o próprio acesso.');
  await pool.query('UPDATE usuarios SET removido_em = ?, email = NULL WHERE id = ?', [agora(), x.id]);
  await pool.query('DELETE FROM sessoes WHERE usuario_id = ?', [x.id]);
  await registrar(u, 'Removeu o acesso de ' + x.nome, x.predio_id); return pessoasDe(x.predio_id, true);
});

/* arquivos */
rota('POST', '/api/arquivos', async ({ u, b }) => {
  const p = await predioDe(u, b.predio); await exigirAcesso(u); limitar('arq:' + u.id, 400, 60);
  return { url: 'api/arquivos/' + await guardarArquivo(u, p.cliente_id, p.id, b.dados) };
}, { max: 9e6 });
async function entregar(req, res, a, publico = false) {
  let b; try { b = await lerArquivo(a); } catch { throw new Recusa('Arquivo não encontrado.', 404); }
  enviar(req, res, 200, b, a.tipo, { 'Cache-Control': publico ? 'public, max-age=3600' : 'private, max-age=3600', 'Content-Security-Policy': "default-src 'none'; sandbox", ...(a.tipo === 'application/pdf' ? { 'Content-Disposition': 'attachment' } : {}) });
}
rota('GET', '/api/arquivos/:id', async ({ u, q, req, res }) => {
  const a = await uma('SELECT * FROM arquivos WHERE id = ? AND predio_id IS NOT NULL', [q.id]);
  if (!a) throw new Recusa('Arquivo não encontrado.', 404);
  await predioDe(u, a.predio_id);
  if (u.perfil !== 'admin' && !await cobranca.temAcesso(u.cliente_id)) await exigirResponsavel(u);
  await entregar(req, res, a);
});
rota('GET', '/api/logo/:id', async ({ q, req, res }) => {
  const a = await uma('SELECT a.* FROM arquivos a JOIN clientes c ON c.logo = a.id WHERE a.id = ? AND c.divulgar = 1 AND c.removido_em IS NULL', [q.id]);
  if (!a) throw new Recusa('Arquivo não encontrado.', 404);
  await entregar(req, res, a, true);
}, pub);

/* administração geral: clientes */
function lerCliente(b) {
  const c = { tipo: TIPOS_CLIENTE.includes(b.tipo) ? b.tipo : TIPOS_CLIENTE[0], nome: txt(b.nome), resp: txt(b.resp), email: txt(b.email).toLowerCase(), tel: txt(b.tel, 40), divulgar: b.div === 'sim' ? 1 : 0, nome_site: txt(b.nsite) };
  if (c.nome.length < 3) throw new Recusa('Informe o nome do cliente.');
  if (!emailOk(c.email)) throw new Recusa('Informe um e-mail válido: ele é usado na cobrança e no login.');
  return c;
}
async function acessoAdministradora(c, id, d, senha) {
  if (d.tipo !== 'Administradora') return;
  const ja = await uma("SELECT * FROM usuarios WHERE cliente_id = ? AND perfil = 'adm' AND removido_em IS NULL", [id], c);
  if (!ja) return criarUsuario(c, { perfil: 'adm', clienteId: id, nome: d.resp || d.nome, email: d.email, senha: await embaralharSenha(exigirSenha(senha, minimoDe('adm'))) });
  try { await c.query('UPDATE usuarios SET nome = ?, email = ?, senha = ? WHERE id = ?', [d.resp || d.nome, d.email, senha ? await embaralharSenha(exigirSenha(senha, minimoDe('adm'))) : ja.senha, ja.id]); }
  catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new Recusa('Este e-mail já é usado em outra conta.', 409); throw e; }
  if (senha) { await c.query(`UPDATE usuarios SET ${SEM_DUAS_ETAPAS} WHERE id = ?`, [ja.id]); await c.query('DELETE FROM sessoes WHERE usuario_id = ?', [ja.id]); }
}
/* Condomínio direto: o síndico entra com o e-mail do cadastro. Corrigido aqui, o código de entrada passa a ir para o e-mail certo. */
async function emailDoSindico(c, cli, novo) {
  if (cli.tipo === 'Administradora' || cli.email === novo) return;
  try { await c.query("UPDATE usuarios SET email = ? WHERE cliente_id = ? AND perfil = 'sindico' AND email = ? AND removido_em IS NULL", [novo, cli.id, cli.email]); }
  catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new Recusa('Este e-mail já é usado em outra conta.', 409); throw e; }
}
rota('POST', '/api/admin/clientes', async ({ u, b }) => {
  soAdmin(u); const d = lerCliente(b), id = novoId();
  await transacao(async c => { await c.query('INSERT INTO clientes SET ?, id = ?, criado_em = ?', [d, id, agora()]); await acessoAdministradora(c, id, d, b.senha); });
  await registrar(u, 'Cliente cadastrado: ' + d.nome); return { id };
});
rota('POST', '/api/admin/clientes/:id', async ({ u, q, b }) => {
  soAdmin(u); const cli = await clienteDe(q.id); if (!cli) throw new Recusa('Cliente não encontrado.', 404);
  const d = lerCliente({ ...b, tipo: cli.tipo });
  await transacao(async c => { await c.query('UPDATE clientes SET ? WHERE id = ?', [d, cli.id]); await acessoAdministradora(c, cli.id, d, b.senha); await emailDoSindico(c, cli, d.email); });
  await registrar(u, 'Cliente alterado: ' + d.nome); return { id: cli.id };
});
rota('POST', '/api/admin/clientes/:id/remover', async ({ u, q }) => {
  soAdmin(u);
  if (await uma('SELECT 1 AS s FROM predios WHERE cliente_id = ? AND removido_em IS NULL LIMIT 1', [q.id])) throw new Recusa('Exclua os prédios deste cliente antes de excluí-lo.', 409);
  if (await uma("SELECT 1 AS s FROM pedidos WHERE cliente_id = ? AND situacao NOT IN ('cancelada','estornada','recusada') LIMIT 1", [q.id])) throw new Recusa('Cancele a assinatura deste cliente antes de excluí-lo.', 409);
  await pool.query('UPDATE clientes SET removido_em = ?, divulgar = 0 WHERE id = ?', [agora(), q.id]); return { ok: true };
});
/* A administração baixou a cópia dos dados de um contrato encerrado. */
rota('POST', '/api/admin/clientes/:id/copia', async ({ u, q }) => {
  soAdmin(u); const cli = await clienteDe(q.id); if (!cli?.fim_em) throw new Recusa('Este contrato não está encerrado.', 409);
  await pool.query('UPDATE clientes SET copia_em = ? WHERE id = ?', [hoje(), cli.id]); await registrar(u, 'Backup do fim de contrato: ' + cli.nome); return { ok: true };
});
rota('POST', '/api/admin/clientes/:id/logo', async ({ u, q, b }) => {
  soAdmin(u); const cli = await clienteDe(q.id); if (!cli) throw new Recusa('Cliente não encontrado.', 404);
  if (!/^data:image\//.test(b.dados ?? '')) throw new Recusa('Envie uma imagem.');
  const id = await guardarArquivo(u, cli.id, null, b.dados);
  await pool.query('UPDATE clientes SET logo = ? WHERE id = ?', [id, cli.id]); return { url: 'api/logo/' + id };
}, { max: 9e6 });

/* administração geral: cortesias e descontos */
const PRAZOS = [1, 2, 3, 6, 12];
/* Mesmo dia, n meses à frente; em mês mais curto, o último dia dele. */
function daquiAMeses(n) {
  const [a, m, d] = hoje().split('-').map(Number), ultimo = new Date(Date.UTC(a, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + n, Math.min(d, ultimo))).toISOString().slice(0, 10);
}
function lerPrazo(b) {
  if (b.prazo === 'sem') return null;
  if (b.prazo === 'data') {
    const d = String(b.fim ?? ''), x = new Date(d + 'T12:00:00Z');
    if (!/^20\d\d-\d\d-\d\d$/.test(d) || isNaN(x) || x.toISOString().slice(0, 10) !== d || d < hoje()) throw new Recusa('Escolha uma data de hoje em diante.');
    return d;
  }
  if (!PRAZOS.includes(Number(b.prazo))) throw new Recusa('Escolha o prazo.');
  return daquiAMeses(Number(b.prazo));
}
rota('GET', '/api/admin/cortesias', async ({ u }) => {
  soAdmin(u);
  const clientes = await Promise.all((await linhas('SELECT * FROM clientes WHERE removido_em IS NULL ORDER BY nome')).map(async c => {
    const torres = await cobranca.torresCobradas(c.id), car = montarCarrinho(torres, await cobranca.cortesiasAtivas(c.id)), p = await cobranca.assinaturaAtual(c.id), proxima = cobranca.proximaCobranca(p);
    return { id: c.id, nome: c.nome, resp: c.resp, tipo: c.tipo, email: c.email, tel: c.tel, criado_em: c.criado_em.slice(0, 10), esperando: !p && !c.aceite && !await cobranca.temAcesso(c.id) && !await uma('SELECT 1 AS s FROM cortesias WHERE cliente_id = ? LIMIT 1', [c.id]), valor: car.valor, proxima, torres: torres.map((t, i) => ({ id: t.id, nome: t.nome, predio_id: t.predio_id, predio: t.predio, ...car.torres[i] })) };
  }));
  const l = await linhas(`SELECT k.*, c.nome AS cliente, c.email, p.nome AS predio, t.nome AS torre FROM cortesias k JOIN clientes c ON c.id = k.cliente_id
    LEFT JOIN predios p ON p.id = k.predio_id LEFT JOIN torres t ON t.predio_id = k.predio_id AND t.id = k.torre_id WHERE c.removido_em IS NULL ORDER BY k.criado_em DESC`);
  return { clientes, cortesias: l.map(k => ({ id: k.id, cliente: k.cliente, email: k.email, percentual: k.percentual, inicio: k.inicio, fim: k.fim, motivo: k.motivo,
    alvo: !k.predio_id ? 'Todas as torres' : (k.predio ?? 'Prédio') + (k.torre_id ? ' · ' + (k.torre ?? 'torre retirada') : ''), st: k.encerrada_em ? 'encerrada' : k.fim && k.fim < hoje() ? 'terminada' : 'ativa' })) };
});
rota('POST', '/api/admin/cortesias', async ({ u, b }) => {
  soAdmin(u);
  const cli = await clienteDe(txt(b.cliente, 32)), percentual = Number(b.percentual), pid = txt(b.predio, 32) || null, tid = txt(b.torre, 32) || null;
  if (!cli) throw new Recusa('Escolha o cliente.');
  if (!Number.isInteger(percentual) || percentual < 1 || percentual > 100) throw new Recusa('O desconto vai de 1 a 100, sem casas decimais.');
  if ((tid && !pid) || (pid && !await uma('SELECT 1 AS s FROM predios WHERE id = ? AND cliente_id = ? AND removido_em IS NULL', [pid, cli.id])) || (tid && !await uma('SELECT 1 AS s FROM torres WHERE predio_id = ? AND id = ?', [pid, tid]))) throw new Recusa('Prédio ou torre não encontrado neste cliente.', 404);
  const d = { id: novoId(), cliente_id: cli.id, predio_id: pid, torre_id: tid, percentual, inicio: hoje(), fim: lerPrazo(b), motivo: txt(b.motivo, 200), usuario_id: u.id, criado_em: agora() };
  const tinha = await cobranca.temAcesso(cli.id);
  await cobranca.conceder(d, b.encerrar === true);
  /* Quem estava esperando recebe o aviso de que já pode entrar. Se o e-mail falhar, a cortesia vale do mesmo jeito. */
  if (!tinha && await cobranca.temAcesso(cli.id)) avisar(cli.id, 'cortesia:' + d.id, cli.email, 'Seu acesso ao Raio-X Predial foi liberado',
    `Olá, ${cli.resp || cli.nome}.\n\nO acesso de ${cli.nome} ao Raio-X Predial foi liberado como cortesia${d.fim ? `, até ${d.fim.split('-').reverse().join('/')}` : ''}. Nada será cobrado${d.fim ? ' nesse período, e a assinatura não começa sozinha depois dele' : ''}.\n\nPara usar, entre com o seu e-mail e a sua senha em ${config.site}/#admin`).catch(e => console.error('aviso da cortesia', e.message));
  await registrar(u, `${percentual === 100 ? 'Isenção' : `Desconto de ${percentual}%`} para ${cli.nome}, ${d.fim ? 'até ' + d.fim.split('-').reverse().join('/') : 'sem prazo'}`, pid);
  return { ok: true };
});
rota('POST', '/api/admin/cortesias/:id/encerrar', async ({ u, q }) => {
  soAdmin(u); const x = await uma('SELECT k.*, c.nome FROM cortesias k JOIN clientes c ON c.id = k.cliente_id WHERE k.id = ?', [q.id]);
  if (!x) throw new Recusa('Cortesia não encontrada.', 404);
  await cobranca.encerrarCortesia(x); await registrar(u, `Encerrou a cortesia de ${x.percentual}% de ${x.nome}`, x.predio_id);
  return { ok: true };
});

/* administração geral: E-mails */
const FALHOU = 'O e-mail não saiu. Confira o endereço e tente de novo em instantes.';
const exigirCorreio = u => { soAdmin(u); if (!emailLigado()) throw new Recusa('O envio de e-mails está desligado. Falta configurar o e-mail no servidor.', 409); limitar('carta:' + u.id, 60, 60); };
const exigirChave = v => { if (!/^[\w-]{16,50}$/.test(v ?? '')) throw new Recusa('Atualize a página e tente de novo.'); return v; };
/* Relatório com muitas fotos demora: passado este tempo, a tela é liberada e o envio termina sozinho. */
const comPressa = (fn, ms = 12e3) => Promise.race([fn, new Promise(r => setTimeout(r, ms, 'enviando').unref())]);
rota('GET', '/api/admin/emails', async ({ u }) => {
  soAdmin(u);
  const predios = await linhas('SELECT id, cliente_id, nome FROM predios WHERE removido_em IS NULL ORDER BY nome');
  const clientes = await Promise.all((await linhas('SELECT * FROM clientes WHERE removido_em IS NULL ORDER BY nome')).map(async c => ({ id: c.id, nome: c.nome, email: c.email, modelos: await modelosDe(c), predios: predios.filter(p => p.cliente_id === c.id).map(p => ({ id: p.id, nome: p.nome })) })));
  const mensagens = await linhas(`SELECT m.id, m.em, m.usuario_id IS NOT NULL AS manual, m.tipo, m.para, m.assunto, m.anexos, m.st, m.cliente_id, c.nome AS cliente FROM mensagens m LEFT JOIN clientes c ON c.id = m.cliente_id ORDER BY m.em DESC LIMIT 200`);
  return { ligado: emailLigado(), de: config.correio.de, meu: u.email, clientes, mensagens: mensagens.map(m => ({ ...m, manual: !!m.manual, st: m.st === 'enviando' && m.em < agora(-15 * 6e4) ? 'incerto' : m.st })) };
});
rota('GET', '/api/admin/emails/:id', async ({ u, q }) => {
  soAdmin(u); const m = await uma('SELECT texto FROM mensagens WHERE id = ?', [q.id]); if (!m) throw new Recusa('E-mail não encontrado.', 404); return m;
});
/* Para: um cliente (vai ao e-mail do cadastro), outro endereço, ou a própria administração, como teste. */
async function destino(u, b) {
  const cli = b.cliente ? await clienteDe(txt(b.cliente, 32)) : null;
  if (b.cliente && !cli) throw new Recusa('Cliente não encontrado.', 404);
  const para = b.teste === true ? u.email : txt(b.para).toLowerCase() || cli?.email;
  if (!para || !emailOk(para)) throw new Recusa('Informe um e-mail válido.');
  return { cli, para };
}
rota('POST', '/api/admin/emails', async ({ u, b }) => {
  exigirCorreio(u);
  const { cli, para } = await destino(u, b), assunto = txt(b.assunto, 150), texto = String(b.texto ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim();
  if (!assunto) throw new Recusa('Escreva o assunto.');
  if (!texto) throw new Recusa('Escreva a mensagem.');
  if (texto.length > 10000) throw new Recusa('A mensagem passou de 10.000 letras.');
  const st = await comPressa(mandar({ chave: exigirChave(b.chave), usuarioId: u.id, clienteId: b.teste === true ? null : cli?.id, tipo: b.teste === true ? 'teste' : 'avulso', para, assunto: b.teste === true ? `[Teste] ${assunto}` : assunto, texto }));
  if (st === 'falhou') throw new Recusa(FALHOU, 502);
  await registrar(u, `E-mail ${b.teste === true ? 'de teste' : `para ${cli?.nome ?? para}`}: ${assunto}`);
  return { st, para };
});
rota('POST', '/api/admin/emails/relatorio', async ({ u, b }) => {
  exigirCorreio(u);
  const p = await predioDe(u, b.predio), cli = await clienteDe(p.cliente_id), periodo = exigirPeriodo(String(b.periodo ?? '')), chave = exigirChave(b.chave);
  const { para } = await destino(u, { cliente: cli.id, para: b.para });
  if (!periodoInteiro(p, periodo)) throw new Recusa('Os registros deste período já passaram dos 12 meses e podem ter sido apagados. O relatório completo é o que foi enviado na época.', 409);
  const envio = reenviar(p, cli, periodo, { chave, usuarioId: u.id, para }).then(ok => ok ? 'enviado' : 'falhou', e => { console.error('reenvio de relatório', e.message); return 'falhou'; });
  const st = await comPressa(envio);
  if (st === 'falhou') throw new Recusa(FALHOU, 502);
  await registrar(u, `Relatório de ${nomeDoPeriodo(periodo)} reenviado para ${para === cli.email ? cli.nome : para}`, p.id);
  return { st, para };
});

/* administração geral: Financeiro */
const SITUACOES = ['aberta', 'aguardando', 'paga', 'ativa', 'teste', 'vencida', 'atrasada', 'devolvendo', 'estornada', 'contestada', 'cancelada'];
rota('GET', '/api/admin/resumo', async ({ u, url }) => { soAdmin(u); const mes = url.searchParams.get('mes') ?? ''; return cobranca.resumoNaCentral(/^\d{4}-\d\d$/.test(mes) ? mes : hoje().slice(0, 7)); });
rota('GET', '/api/admin/vendas', async ({ u, url }) => {
  soAdmin(u); const f = {}, p = url.searchParams;
  if (SITUACOES.includes(p.get('situacao'))) f.situacao = p.get('situacao');
  for (const k of ['email', 'referencia']) if (p.get(k)) f[k] = txt(p.get(k)); if (f.email) f.email = f.email.toLowerCase();
  for (const k of ['de', 'ate']) if (/^\d{4}-\d\d-\d\d$/.test(p.get(k) ?? '')) f[k] = p.get(k);
  f.pagina = String(Math.max(1, Math.trunc(Number(p.get('pagina'))) || 1));
  const r = await cobranca.listarNaCentral(f), refs = r.vendas.map(v => v.referencia);
  const meus = new Map((refs.length ? await linhas('SELECT * FROM pedidos WHERE referencia IN (?)', [refs]) : []).map(x => [x.referencia, x]));
  return { ...r, vendas: r.vendas.map(v => { const m = meus.get(v.referencia), x = m && cobranca.retratoPedido(m); return { ...v, cid: m?.cliente_id ?? '', pode_cancelar: !!x?.pode_cancelar, pode_estornar: !!m && !!v.pago_em && !['estornada', 'devolvendo', 'cancelada'].includes(v.situacao) }; }) };
});
const pedidoAdmin = async (u, ref) => { soAdmin(u); const p = await uma('SELECT * FROM pedidos WHERE referencia = ?', [ref]); if (!p) throw new Recusa('Este pedido não é do site. Use a WL Central.', 404); return p; };
rota('POST', '/api/admin/vendas/:ref/cancelar', async ({ u, q }) => { const p = await pedidoAdmin(u, q.ref); await cobranca.cancelar(p); await registrar(u, 'Financeiro: cancelou ' + p.referencia); return { ok: true }; });
rota('POST', '/api/admin/vendas/:ref/estornar', async ({ u, q }) => { const p = await pedidoAdmin(u, q.ref); await cobranca.reembolsar(p, true); await registrar(u, 'Financeiro: estornou ' + p.referencia); return { ok: true }; });
rota('GET', '/api/admin/ligacao', async ({ u }) => { soAdmin(u); return { ...await cobranca.testarLigacao(), cobranca: config.cobranca, avisos: config.site + '/api/avisos-central' }; });
rota('POST', '/api/admin/produtos', async ({ u }) => { soAdmin(u); const r = await cobranca.enviarProdutos(); await registrar(u, 'Enviou os produtos para a central'); return r; });

rota('GET', '/api/admin/seguranca', async ({ u, req }) => {
  soAdmin(u);
  const t = await uma("SELECT COUNT(*) AS n FROM registros WHERE acao LIKE 'Tentativa de entrada recusada%' AND em > ?", [agora(-7 * 864e5)]);
  return { duas: !!u.duas_etapas, recusadas: t.n, ip: ipDe(req) };
});

/* cópias de segurança: só a administração, e tudo o que sai ou muda pede a senha de novo */
async function confirmarSenha(u, senha) {
  soAdmin(u); limitar('copia-senha:' + u.id, 8, 15);
  if (!await conferirSenha(senha, u.senha)) throw new Recusa('A senha não confere.', 403);
  zerarLimite('copia-senha:' + u.id);
}
const arquivoDaCopia = x => txt(x, 40) + '.jsonl.gz';
/* Senha confirmada vira um endereço que vale 5 minutos, só para esta conta e só para este arquivo. O navegador baixa direto para o disco. */
const selo = (u, tipo, qual, ate) => createHmac('sha256', config.segredoSite).update(['copia', u.id, tipo, qual, ate].join('|')).digest('hex');
rota('GET', '/api/admin/copias', async ({ u }) => {
  soAdmin(u); const l = await listarCopias();
  return { dias: DIAS_COPIA, copias: l.map(x => ({ ...x, nome: x.nome.replace('.jsonl.gz', '') })), fotos: await mesesDeFotos() };
});
rota('GET', '/api/admin/copias/:nome/predios', async ({ u, q }) => { soAdmin(u); limitar('copia:' + u.id, 60, 10); return prediosDaCopia(arquivoDaCopia(q.nome)); });
rota('POST', '/api/admin/copias/baixar', async ({ u, b }) => {
  await confirmarSenha(u, b.senha);
  const tipo = b.tipo === 'fotos' ? 'fotos' : 'dados', qual = txt(b.qual, 40), ate = Date.now() + 3e5;
  if (!/^[\w-]{1,40}$/.test(qual)) throw new Recusa('Escolha o que baixar.');
  await registrar(u, tipo === 'fotos' ? `Baixou as fotos e documentos de ${qual}` : `Baixou a cópia de segurança ${qual}`);
  return { url: `api/admin/copias/${tipo}/${qual}?ate=${ate}&selo=${selo(u, tipo, qual, ate)}` };
});
rota('GET', '/api/admin/copias/:tipo/:qual', async ({ u, q, url, res }) => {
  soAdmin(u);
  const ate = Number(url.searchParams.get('ate')), a = Buffer.from(selo(u, q.tipo, q.qual, ate)), b = Buffer.from(url.searchParams.get('selo') ?? '');
  if (!(ate > Date.now()) || a.length !== b.length || !timingSafeEqual(a, b)) throw new Recusa('Este endereço venceu. Peça a cópia de novo.', 403);
  const s = q.tipo === 'fotos' ? await fotosDoMes(q.qual) : await paraBaixar(arquivoDaCopia(q.qual));
  res.writeHead(200, { 'Content-Type': q.tipo === 'fotos' ? 'application/x-tar' : 'application/gzip', 'Cache-Control': 'private, no-store', 'Content-Disposition': `attachment; filename="raio-x-${q.tipo}-${q.qual}.${q.tipo === 'fotos' ? 'tar' : 'jsonl.gz'}"` });
  await pipeline(s, res).catch(e => { if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw e; });
});
rota('POST', '/api/admin/copias/devolver', async ({ u, b }) => {
  await confirmarSenha(u, b.senha); const p = await predioDe(u, b.predio);
  await devolverPredio(u, arquivoDaCopia(b.nome), p.id); return { ok: true };
});

/* ---------- atendimento ---------- */
const mesmaOrigem = req => { const o = req.headers.origin; if (req.headers['sec-fetch-site'] === 'cross-site') return false; if (!o) return true; try { return new URL(o).host === req.headers.host || o === config.site; } catch { return false; } };
async function atender(req, res) {
  let url; try { url = new URL(req.url, 'http://site'); } catch { throw new Recusa('Endereço inválido.'); }
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin'); res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()'); res.setHeader('Cross-Origin-Opener-Policy', 'same-origin'); res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', CSP); if (config.site.startsWith('https:')) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  if (url.pathname.startsWith('/api/')) res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  /* Avisos da central: sem login, porque quem protege é a assinatura. O corpo é lido cru. */
  if (url.pathname === '/api/avisos-central') {
    if (req.method !== 'POST') return enviar(req, res, 405, '', 'text/plain');
    return enviar(req, res, await receberAviso(await lerCorpo(req, 1e6), req.headers), '', 'text/plain');
  }
  /* O conteúdo da cartilha chega aqui uma vez só; veja servidor/cartilha.mjs. */
  if (url.pathname === '/api/cartilha-arquivo' && req.method === 'POST') {
    limitar('carta:' + ipDe(req), 6, 60); const st = await receber(req); if (st !== 200) res.setHeader('Connection', 'close');
    return enviar(req, res, st, { ok: st === 200 });
  }
  if (!url.pathname.startsWith('/api/')) return ['GET', 'HEAD'].includes(req.method) ? estatico(req, res, url) : enviar(req, res, 405, '', 'text/plain');
  const r = rotas.find(x => x.metodo === req.method && x.re.test(url.pathname));
  if (!r) throw new Recusa('Endereço não encontrado.', 404);
  /* Primeiro quem é, depois o que mandou: sem entrar na conta, ninguém faz o servidor receber arquivos grandes. */
  const u = await lerSessao(req);
  if (!u && !r.publico) throw new Recusa('Entre na sua conta para continuar.', 401);
  let b = {};
  if (req.method === 'POST') {
    if (!mesmaOrigem(req) || !/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new Recusa('Pedido recusado.', 403);
    try { b = lerJson(await lerCorpo(req, r.max) || '{}'); } catch (e) { if (e instanceof Recusa) throw e; throw new Recusa('Pedido em formato inválido.'); }
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Recusa('Pedido em formato inválido.');
  }
  const saida = await r.fn({ u, b, q: r.re.exec(url.pathname).groups ?? {}, url, req, res });
  if (!res.headersSent) enviar(req, res, 200, saida ?? { ok: true });
}
/* O cliente recebe o e-mail do pagamento logo depois do aviso, sem segurar a resposta à central. */
async function receberAviso(corpo, cabecalhos) {
  const st = await cobranca.receberAviso(corpo, cabecalhos);
  if (st === 200) setImmediate(() => avisarPagamentos().catch(e => console.error('avisos de pagamento', e.message)));
  return st;
}
const servidor = http.createServer((req, res) => atender(req, res).catch(e => {
  if (!(e instanceof Recusa)) console.error('falha', req.method, String(req.url).split('?')[0], e.code ?? '', e.message);
  if (res.headersSent) return res.destroy();
  if (!req.complete) res.setHeader('Connection', 'close');
  enviar(req, res, e instanceof Recusa ? e.status : 500, { erro: e instanceof Recusa ? e.message : 'Algo deu errado aqui. Tente de novo em instantes.', ...(e instanceof Recusa ? e.extra : {}) });
}));

/* Sem segurar conexões lentas de propósito. */
servidor.headersTimeout = 20e3; servidor.requestTimeout = 120e3; servidor.maxHeadersCount = 100;

/* Dona sem acesso (senha esquecida ou celular perdido): um valor novo em ADMIN_REDEFINIR faz valer, uma vez só, a senha de ADMIN_SENHA. */
async function redefinirAdministrador() {
  const v = config.admin.redefinir && createHash('sha256').update(config.admin.redefinir).digest('hex');
  if (!v || (await uma("SELECT valor FROM ajustes WHERE nome = 'admin_redefinido'"))?.valor === v) return;
  const u = await uma("SELECT * FROM usuarios WHERE perfil = 'admin' AND email = ? AND removido_em IS NULL", [config.admin.email]);
  if (!u) { console.error('ADMIN_REDEFINIR: nenhum administrador com o e-mail de ADMIN_EMAIL.'); return; }
  let senha;
  try { senha = exigirSenha(config.admin.senha, minimoDe('admin')); } catch (e) { console.error('ADMIN_SENHA:', e.message); return; }
  await pool.query(`UPDATE usuarios SET senha = ?, ${SEM_DUAS_ETAPAS} WHERE id = ?`, [await embaralharSenha(senha), u.id]);
  await pool.query('DELETE FROM sessoes WHERE usuario_id = ?', [u.id]);
  await pool.query("INSERT INTO ajustes (nome, valor) VALUES ('admin_redefinido', ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)", [v]);
  await registrar(u, 'Senha da administração redefinida pela configuração do servidor');
}
async function primeiroAdministrador() {
  if (await uma("SELECT 1 AS s FROM usuarios WHERE perfil = 'admin' AND removido_em IS NULL LIMIT 1")) return;
  if (!emailOk(config.admin.email)) { console.error('Defina ADMIN_EMAIL e ADMIN_SENHA para criar o primeiro acesso da administração.'); return; }
  let senha;
  try { senha = exigirSenha(config.admin.senha, minimoDe('admin')); } catch (e) { console.error('ADMIN_SENHA:', e.message); return; }
  await criarUsuario(pool, { perfil: 'admin', clienteId: null, nome: 'Administrador geral', email: config.admin.email, senha: await embaralharSenha(senha) });
}
conferirConfig();
await criarTabelas(); await prepararPasta(); await primeiroAdministrador(); await redefinirAdministrador(); await prepararPagina();
servidor.listen(config.porta, () => console.log(`Raio-X Predial no ar na porta ${config.porta}. Cobrança: ${cobranca.aberta() ? 'central' : 'fechada'}.`));
if (cobranca.central) cobranca.enviarProdutos().then(r => console.log('Produtos enviados à central:', r.ativos), e => console.error('Produtos não enviados:', e.message));
conferirCorreio().then(mandarTeste).catch(e => console.error('e-mail de teste', e.message));
const diaria = () => cobranca.conferenciaDiaria().then(cobranca.acertarCortesias).catch(e => console.error('conferência diária', e.message)).then(rotinaDeEncerramento).catch(e => console.error('fim de contrato', e.message)).then(rotinaDeRelatorios).catch(e => console.error('relatórios', e.message));
/* O endereço de quem entrou fica 6 meses (Marco Civil da Internet, art. 15) e depois é apagado. */
const limpeza = () => Promise.all([pool.query('UPDATE registros SET ip = NULL WHERE ip IS NOT NULL AND em < ?', [agora(-183 * 864e5)]), pool.query('DELETE FROM sessoes WHERE expira_em < ?', [agora()]), pool.query('DELETE FROM codigos_entrada WHERE janela_em < ?', [agora(-864e5)]), pool.query('DELETE FROM mensagens WHERE em < ?', [agora(-365 * 864e5)])]).catch(e => console.error('limpeza', e.message));
setInterval(limpeza, 6 * 36e5).unref(); setTimeout(limpeza, 20e3).unref();
const copiar = () => rotinaDeCopias().catch(e => console.error('CÓPIA DE SEGURANÇA NÃO FEITA:', e.message));
setInterval(copiar, 36e5).unref(); setTimeout(copiar, 5e3).unref();
setInterval(diaria, 36e5).unref(); setTimeout(diaria, 15e3).unref();
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { servidor.close(() => pool.end().finally(() => process.exit(0))); servidor.closeIdleConnections(); setTimeout(() => process.exit(0), 5000).unref(); });
