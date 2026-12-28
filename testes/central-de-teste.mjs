/* WL Central de TESTE: roda sozinha, sem internet e sem dinheiro. Serve só para o projeto do site testar a ligação.
   node central-de-teste.mjs --porta 8199 --aviso http://127.0.0.1:3000/api/aviso-central --dominio localhost
   Chave e segredo de teste: os dois valores abaixo. Nada fica gravado: ao parar, tudo some.
   Para simular o que acontece depois: POST /_teste/pagar | vencer | devolver | fim  com {"codigo":"WLC..."} */
import http from 'node:http';
import { createHmac, randomInt } from 'node:crypto';
const arg = (n, p) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : p; };
const porta = Number(arg('porta', 8199)), aviso = arg('aviso', ''), dominio = arg('dominio', '');
export const CHAVE = 'wl_' + 'T'.repeat(40), SEGREDO = 'segredo-de-teste';
const produtos = new Map(), vendas = new Map(); let nAviso = 0;
const CICLOS = { AVULSO: 0, MONTHLY: 1, QUARTERLY: 3, SEMIANNUALLY: 6, YEARLY: 12 };
const FORMAS = ['UNDEFINED', 'BOLETO', 'PIX', 'CREDIT_CARD'];
class Falha extends Error { constructor(m, h = 400) { super(m); this.h = h; } }
/* Primeira data com este dia do mês, a partir de uma data (inclusive). */
const proximoDia = (de, n) => { const x = new Date(de + 'T12:00:00Z'); while (x.getUTCDate() !== n) x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const dia = (d = 0, m = 0) => { const x = new Date(new Date().toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' }) + 'T12:00:00Z'); x.setUTCMonth(x.getUTCMonth() + m); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
const hoje = () => dia(), txt = (v, n) => String(v ?? '').trim().slice(0, n);
const codigo = t => t + Array.from({ length: 12 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)]).join('');
function documento(v) {
  const d = String(v ?? '').replace(/\D/g, ''); if (/^(\d)\1+$/.test(d) || ![11, 14].includes(d.length)) return false;
  for (let t = d.length - 2; t < d.length; t++) { let s = 0, p = d.length === 11 ? t + 1 : t - 7; for (let i = 0; i < t; i++) { s += d[i] * p--; if (p < 2 && d.length === 14) p = 9; } if ((s * 10) % 11 % 10 != d[t]) return false; }
  return true;
}
function carrinho(p) {
  const ped = p.itens ?? [{ produto: p.produto }], itens = []; let soma = 0, ciclo, parcelas = 99, acesso = 0, semFim = false, teste = 99;
  if (!Array.isArray(ped) || !ped.length || ped.length > 200) throw new Falha('Informe os itens da venda.');
  for (const i of ped) {
    const cod = txt(i.produto, 120), q = Number(i.quantidade ?? 1), x = produtos.get(cod);
    if (!(q >= 1 && q <= 1000) || itens.some(y => y.produto === cod)) throw new Falha('Quantidade inválida ou produto repetido.');
    if (!x?.ativo) throw new Falha(`Produto não cadastrado para este site: ${cod}`, 404);
    if (ciclo && ciclo !== x.ciclo) throw new Falha('Não misture compra única e assinatura na mesma venda.');
    ciclo = x.ciclo; soma += Math.round(x.valor * 100) * q; parcelas = Math.min(parcelas, x.parcelas); acesso = Math.max(acesso, x.dias_acesso); semFim ||= !x.dias_acesso; teste = Math.min(teste, x.dias_teste);
    itens.push({ produto: cod, nome: x.nome, quantidade: q, valor: x.valor });
  }
  const d = Number(p.desconto ?? 0); if (!(d >= 0)) throw new Falha('Desconto inválido.');
  const total = soma - Math.round(d * 100); if (total < 500) throw new Falha('O valor mínimo de cobrança é R$ 5,00.');
  return { itens, valor: total / 100, ciclo, parcelas, dias: semFim ? 0 : acesso, teste, descricao: itens[0].nome + (itens.length > 1 ? ` e mais ${itens.length - 1}` : itens[0].quantidade > 1 ? ` (${itens[0].quantidade})` : '') };
}
function vender(p, base) {
  const k = carrinho(p), assin = k.ciclo !== 'AVULSO', forma = txt(p.forma ?? 'UNDEFINED', 15).toUpperCase() || 'UNDEFINED', parc = Number(p.parcelas ?? 1), ref = txt(p.referencia, 120), ret = txt(p.retorno, 400), c = p.cliente ?? {};
  if (!FORMAS.includes(forma)) throw new Falha('Forma de pagamento desconhecida.');
  if (!(parc >= 1 && parc <= k.parcelas)) throw new Falha('Este produto não aceita essa quantidade de parcelas.');
  if (parc > 1 && (assin || forma !== 'CREDIT_CARD')) throw new Falha('Parcelamento só em compra única no cartão de crédito.');
  if (parc > 1 && k.valor / parc < 5) throw new Falha('Cada parcela precisa ter pelo menos R$ 5,00.');
  if (!ref) throw new Falha('Informe a referência do pedido no site.');
  if (ret && dominio) { let h = ''; try { h = new URL(ret).hostname; } catch {} if (h !== dominio && !h.endsWith('.' + dominio)) throw new Falha('O endereço de retorno precisa ser do próprio site.'); }
  const dv = p.dia_vencimento ?? null;
  if (dv !== null && !(Number.isInteger(Number(dv)) && dv >= 1 && dv <= 28)) throw new Falha('O dia de vencimento vai de 1 a 28.');
  if (txt(c.nome, 160).length < 3) throw new Falha('Informe o nome do cliente.');
  if (!documento(c.documento)) throw new Falha('CPF ou CNPJ inválido.');
  if (!/^\S+@\S+\.\S+$/.test(c.email ?? '')) throw new Falha('E-mail do cliente inválido.');
  const doc = String(c.documento).replace(/\D/g, ''), ja = [...vendas.values()].find(v => v.referencia === ref);
  if (ja) { if (JSON.stringify(ja.itens) !== JSON.stringify(k.itens) || ja.valor !== k.valor || ja.doc !== doc) throw new Falha('Esta referência já foi usada em outro pedido.', 409); return resumo(ja); }
  const cod = codigo(assin ? 'WLA' : 'WLC'), teste = assin && k.teste > 0 && !p.sem_teste;
  const v = { codigo: cod, assin, doc, referencia: ref, retorno: ret, itens: k.itens, descricao: k.descricao, email: c.email.toLowerCase(), cliente: c.nome, valor: k.valor, ciclo: k.ciclo, parcelas: parc, dias: k.dias, forma, criado_em: new Date().toISOString().slice(0, 19).replace('T', ' '),
    situacao: assin ? (teste ? 'teste' : 'aguardando') : 'aberta', vencimento: teste && dv ? proximoDia(dia(k.teste), Number(dv)) : dia(teste ? k.teste : Math.max(0, Math.min(30, Number(p.dias_vencimento ?? 3)))), acesso: teste, acesso_ate: null, teste_ate: null, pago_em: null, estorno_link: null, aberta: true, link: `${base}/_teste/pagina/${cod}` };
  if (teste) v.teste_ate = v.vencimento; vendas.set(cod, v); return resumo(v);
}
function resumo(v) {
  const r = { codigo: v.codigo, tipo: v.assin ? 'assinatura' : 'compra', referencia: v.referencia, itens: v.itens, produto: v.itens[0]?.produto ?? null, descricao: v.descricao, email: v.email, cliente: v.cliente, situacao: v.situacao, criado_em: v.criado_em, acesso: v.acesso, acesso_ate: v.acesso_ate ?? v.teste_ate, valor: v.valor };
  return { ...r, ...(v.assin ? { ciclo: v.ciclo, teste_ate: v.teste_ate } : { parcelas: v.parcelas }), link: v.aberta ? v.link : null, vencimento: v.assin && !v.aberta ? null : v.vencimento, pago_em: v.pago_em, nota_fiscal: null, estorno_link: v.estorno_link, fatura: v.assin && !v.pago_em && !v.aberta ? null : v.link ?? null };
}
async function avisar(v, evento) {
  if (!aviso) return 'sem endereço de avisos';
  const corpo = JSON.stringify({ aviso: ++nAviso, evento, ...(v ? resumo(v) : {}) }), hora = String(Math.floor(Date.now() / 1000));
  try { const r = await fetch(aviso, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json', 'X-Central-Hora': hora, 'X-Central-Assinatura': createHmac('sha256', SEGREDO).update(`${hora}.${corpo}`).digest('hex') }, body: corpo, signal: AbortSignal.timeout(10000) });
    console.log(`aviso ${evento} ${v?.referencia ?? ''}: o site respondeu ${r.status}`); return r.status; } catch (e) { console.log(`aviso ${evento}: ${e.message}`); return e.message; }
}
function pagar(v) {
  if (!v.aberta) throw new Falha('Não há cobrança em aberto.', 409);
  v.pago_em = hoje(); v.acesso = true; v.aberta = false; v.pagas = (v.pagas ?? 0) + 1;
  if (v.assin) { v.situacao = 'ativa'; const [a, m, d] = v.vencimento.split('-').map(Number); const x = new Date(Date.UTC(a, m - 1 + CICLOS[v.ciclo], Math.min(d, new Date(Date.UTC(a, m + CICLOS[v.ciclo], 0)).getUTCDate()))); v.acesso_ate = x.toISOString().slice(0, 10); }
  else { v.situacao = 'paga'; v.acesso_ate = v.dias ? dia(v.dias) : null; }
}
function estornar(v) {
  if (['estornada', 'devolvendo', 'cancelada'].includes(v.situacao)) return false;
  if (!v.pago_em) throw new Falha(v.assin ? 'O estorno pelo site vale só para a primeira mensalidade, até 7 dias depois do pagamento.' : 'Só dá para estornar uma cobrança paga.', 409);
  if (v.assin && v.pagas > 1) throw new Falha('O estorno pelo site vale só para a primeira mensalidade, até 7 dias depois do pagamento.', 409);
  v.acesso = false; v.aberta = false; v.devolvida = true; v.situacao = v.assin ? 'cancelada' : 'estornada'; if (v.assin) v.acesso_ate = null;
  if (v.forma === 'BOLETO') { v.estorno_link = `${v.link}?devolver=1`; if (!v.assin) v.situacao = 'devolvendo'; } return true;
}
async function tratar(rota, u, p, base) {
  /* Só dos testes do Raio-X Predial: muda a data de vencimento, ou paga sem mandar o aviso. */
  if (rota === 'POST /_teste/vencimento') { vendas.get(p.codigo).vencimento = p.vencimento; return { ok: true }; }
  if (rota === 'POST /_teste/pagar_sem_aviso') { pagar(vendas.get(p.codigo)); return { ok: true }; }
  let m = rota.match(/^POST \/_teste\/(pagar|vencer|devolver|fim|aviso)$/);
  if (m) {
    if (m[1] === 'aviso') return { site_respondeu: await avisar(null, 'ligacao_teste') };
    const v = vendas.get(p.codigo); if (!v) throw new Falha('Pedido não encontrado.', 404); let ev = 'acesso';
    if (m[1] === 'pagar') { pagar(v); ev = 'paga'; } else if (m[1] === 'vencer') { v.situacao = v.assin ? (v.pago_em ? 'atrasada' : 'aguardando') : 'vencida'; v.acesso = false; v.aberta = true; ev = 'vencida'; }
    else if (m[1] === 'devolver') { v.situacao = 'estornada'; v.acesso = false; v.aberta = false; ev = 'estornada'; } else { v.acesso = false; v.acesso_ate = dia(-1); }
    return { site_respondeu: await avisar(v, ev), ...resumo(v) };
  }
  if (rota === 'GET /api/v1/ping') return { ok: true, site: 'Site em teste', dominio, ambiente: 'teste', cobranca_pronta: true, aviso_cadastrado: !!aviso };
  if (rota === 'PUT /api/v1/produtos') {
    if (!Array.isArray(p.produtos)) throw new Falha('Envie a lista de produtos.'); const novos = new Map();
    for (const x of p.produtos) { const n = (c, pd, mx) => Math.max(0, Math.min(mx, Math.trunc(Number(x[c] ?? pd)) || 0)), ciclo = txt(x.ciclo ?? 'AVULSO', 15).toUpperCase(), cod = txt(x.codigo, 120);
      if (!/^[A-Za-z0-9._-]+$/.test(cod) || !txt(x.nome, 160) || !(Number(x.valor) > 0) || !(ciclo in CICLOS) || novos.has(cod)) throw new Falha(`Produto inválido ou repetido: ${cod}`);
      novos.set(cod, { codigo: cod, nome: txt(x.nome, 160), valor: Math.round(x.valor * 100) / 100, ciclo, parcelas: Math.max(1, n('parcelas', 1, 12)), dias_acesso: n('dias_acesso', 0, 36500), dias_teste: n('dias_teste', 0, 30), ativo: true }); }
    if (p.completo) for (const x of produtos.values()) x.ativo = false; for (const [c, x] of novos) produtos.set(c, x);
    return { gravados: novos.size, ativos: [...produtos.values()].filter(x => x.ativo).length };
  }
  if (rota === 'GET /api/v1/produtos') return { produtos: [...produtos.values()].filter(x => x.ativo).map(({ ativo, ...x }) => x) };
  if (rota === 'POST /api/v1/vendas') return [201, vender(p, base)];
  if (rota === 'GET /api/v1/vendas') {
    const f = Object.fromEntries(u.searchParams), l = [...vendas.values()].reverse().filter(v => ['situacao', 'email', 'referencia'].every(c => !f[c] || v[c] === f[c]) && (!f.de || v.criado_em >= f.de) && (!f.ate || v.criado_em.slice(0, 10) <= f.ate)), pg = Math.max(1, Number(f.pagina) || 1);
    return { total: l.length, pagina: pg, paginas: Math.ceil(l.length / 50), vendas: l.slice((pg - 1) * 50, pg * 50).map(resumo) };
  }
  if (rota === 'GET /api/v1/resumo') {
    const mes = /^\d{4}-\d\d$/.test(u.searchParams.get('mes') ?? '') ? u.searchParams.get('mes') : hoje().slice(0, 7), l = [...vendas.values()], s = f => Math.round(l.filter(f).reduce((a, v) => a + v.valor, 0) * 100) / 100, doMes = v => v.pago_em?.startsWith(mes), dev = v => v.devolvida || ['estornada', 'devolvendo'].includes(v.situacao), r = s(v => doMes(v) && !dev(v));
    return { mes, recebido: r, depois_das_taxas: r, pagamentos: l.filter(v => doMes(v) && !dev(v)).length, a_receber: s(v => v.aberta && !['vencida', 'atrasada'].includes(v.situacao)), vencido: s(v => ['vencida', 'atrasada'].includes(v.situacao)), estornado: s(v => doMes(v) && (v.situacao === 'estornada' || (v.assin && v.devolvida))), assinantes_com_acesso: l.filter(v => v.assin && v.acesso).length };
  }
  if (rota === 'POST /api/v1/historico') {
    if (!Array.isArray(p.vendas) || p.vendas.length > 500) throw new Falha('Envie até 500 vendas por vez.'); let novas = 0, rep = 0;
    for (const x of p.vendas) { const ref = txt(x.referencia, 120); if (!ref || !/^\d{4}-\d\d-\d\d$/.test(x.pago_em ?? '') || x.pago_em > hoje() || !(Number(x.valor) >= 0)) throw new Falha(`Venda antiga inválida: ${ref}`);
      if ([...vendas.values()].some(v => v.referencia === ref)) { rep++; continue; } const c = codigo('WLC'); novas++;
      vendas.set(c, { codigo: c, antiga: true, assin: false, referencia: ref, itens: [], descricao: x.descricao || 'Venda anterior', email: txt(x.email, 160).toLowerCase(), cliente: [...vendas.values()].find(v => v.antiga && x.email && v.email === txt(x.email, 160).toLowerCase())?.cliente ?? (x.nome || x.email || 'Cliente antigo'), valor: Number(x.valor), parcelas: 1, situacao: x.estornado_em ? 'estornada' : 'paga', acesso: false, acesso_ate: x.pago_em, vencimento: x.pago_em, pago_em: x.pago_em, criado_em: `${x.pago_em} 12:00:00`, estorno_link: null }); }
    return { gravadas: novas, ja_existiam: rep };
  }
  m = rota.match(/^(GET|POST) \/api\/v1\/vendas\/(WL[AC][A-Z0-9]{12})(\/cancelar|\/estornar|\/alterar)?$/);
  if (m && (m[1] === 'GET') === !m[3]) {
    const v = vendas.get(m[2]); if (!v) throw new Falha('Pedido não encontrado.', 404);
    if (m[3] === '/cancelar' && v.situacao !== 'cancelada') { if (!v.assin && !v.aberta) throw new Falha('Esta cobrança não pode mais ser cancelada.', 409); v.situacao = 'cancelada'; v.aberta = false; if (!v.assin || !v.pago_em) v.acesso = false; await avisar(v, 'cancelada'); }
    if (m[3] === '/estornar') { if (v.antiga) throw new Falha('Esta venda é anterior à central. Devolva pelo meio de pagamento antigo.', 409); if (estornar(v)) { if (v.assin) await avisar(v, 'estornada'); await avisar(v, v.situacao); } }
    if (m[3] === '/alterar') { const k = carrinho(p); if (!v.assin) throw new Falha('Só dá para alterar uma assinatura.', 409); if (v.situacao === 'cancelada') throw new Falha('Esta assinatura não pode ser alterada.', 409); if (k.ciclo !== v.ciclo) throw new Falha('Para mudar o período, cancele e faça outra assinatura.', 409); Object.assign(v, { itens: k.itens, valor: k.valor, descricao: k.descricao }); }
    return resumo(v);
  }
  throw new Falha('Endereço não encontrado.', 404);
}
http.createServer(async (req, res) => {
  let cru = ''; for await (const c of req) cru += c; const base = `http://${req.headers.host}`, u = new URL(req.url, base);
  const enviar = (h, j) => { res.writeHead(h, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(j)); };
  const pg = u.pathname.match(/^\/_teste\/pagina\/(WL[AC]\w{12})$/);
  if (pg && req.method === 'GET') {
    const v = vendas.get(pg[1]); res.writeHead(v ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' }); if (!v) return res.end('Pedido não encontrado.');
    const volta = v.retorno ? v.retorno + (v.retorno.includes('?') ? '&' : '?') + 'pedido=' + v.codigo : '';
    return res.end(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pagamento de teste</title><body style="font:18px system-ui;max-width:30rem;margin:3rem auto;padding:0 1rem"><h1>Pagamento de teste</h1><p>${v.descricao.replace(/[<&]/g, '')}: R$ ${v.valor.toFixed(2).replace('.', ',')}</p><p>Nenhum dinheiro é cobrado aqui.</p><button id="b" style="font:inherit;padding:.6rem 1rem">Fingir que pagou</button><p id="r"></p><script>b.onclick=async()=>{const x=await fetch('/_teste/pagar',{method:'POST',body:JSON.stringify({codigo:${JSON.stringify(v.codigo)}})});const j=await x.json();if(x.ok&&${JSON.stringify(volta).replace(/</g, '\\u003c')})location=${JSON.stringify(volta).replace(/</g, '\\u003c')};else r.textContent=j.erro||'Pago.'}</script>`);
  }
  try {
    if (!u.pathname.startsWith('/_teste/') && req.headers.authorization !== `Bearer ${CHAVE}`) throw new Falha('Chave do site inválida.', 401);
    let p; try { p = JSON.parse(cru || '{}'); } catch { throw new Falha('Pedido em formato inválido.'); }
    const r = await tratar(`${req.method} ${u.pathname}`, u, p, base); Array.isArray(r) ? enviar(...r) : enviar(200, r);
  } catch (e) { enviar(e.h ?? 500, { erro: e.h ? e.message : 'Falha interna.' }); if (!e.h) console.error(e); }
}).listen(porta, '127.0.0.1', () => console.log(`WL Central de teste em http://127.0.0.1:${porta}\nchave: ${CHAVE}\nsegredo: ${SEGREDO}\navisos para: ${aviso || '(não informado)'}`));
