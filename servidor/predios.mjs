/* Dados de cada prédio. O navegador manda só o que mudou; o servidor confere o que cada perfil pode mudar e junta. */
import { hoje, linhas, transacao, uma } from './banco.mjs';
import { emailOk, idOk, Recusa, txt } from './seguranca.mjs';

const LISTAS = ['sistemas', 'plano', 'os', 'chamados', 'forn', 'docs', 'reformas', 'rondas', 'pend', 'zonas', 'ntf'];
const MAPAS = ['vi', 'isph', 'regm'];
const VALORES = ['check', 'ref', 'extra', 'seq', 'ncfg', 'pub', 'offEq', 'lastBk', 'nome', 'cliente', 'endereco', 'andares', 'subsolos', 'ano', 'sindico', 'zelador'];
const LIMITE = { rondas: 1500, ntf: 200 };
/* O zelador registra o serviço; não muda plano, cadastro nem apaga nada. */
const ZELADOR = { listas: { rondas: null, chamados: null, os: null, pend: null, ntf: null, plano: ['ultima'], sistemas: ['qtd', 'local'] }, mapas: ['vi'], valores: ['seq'] };
/* Em uma OS que já existe, o zelador preenche o relatório e a situação. O resto continua como a administração deixou. */
const ZELADOR_SO_MUDA = { ntf: ['lido'], chamados: ['status', 'os'] };
const OS_FIXO = ['num', 'titulo', 'sis', 'tipo', 'resp', 'criada', 'plano', 'chamado', 'notas'];

export const lerJson = t => JSON.parse(t, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
const objeto = v => !!v && typeof v === 'object' && !Array.isArray(v);
/* Cada campo só aceita o tipo de valor que ele guarda: data é data, número é número, código é código.
   Assim ninguém consegue gravar um programa no lugar de uma data para rodar na tela de outra pessoa. */
const DATAS = new Set(['ultima', 'base', 'prazo', 'criada', 'concl', 'emissao', 'validade', 'ini', 'fim', 'data', 'hora', 'dt', 'venc', 'contrato', 'lastBk', 'fch']);
const NUMEROS = new Set(['freq', 'dias', 'qtd', 'custo', 'seq', 'valor', 'pav', 'andares', 'subsolos', 'ano']);
const CODIGOS = new Set(['id', 'cid', 'bid', 'sis', 'tw', 'uid', 'os', 'chamado', 'plano', 'tk', 'cat']);
const IMAGENS = new Set(['fotos', 'anexos', 'img', 'logo']);
function campo(k, x) {
  if (typeof x !== 'string') return x;
  if (DATAS.has(k)) return /^[\d:TZ. -]{0,30}$/.test(x) ? x : '';
  if (NUMEROS.has(k)) return /^-?\d{0,12}([.,]\d{1,6})?$/.test(x) ? x : '';
  if (CODIGOS.has(k)) return /^[\w-]{0,80}$/.test(x) ? x : '';
  /* Foto e documento entram só pelo envio de arquivos, que confere o conteúdo. Aqui passa só o endereço. */
  if (IMAGENS.has(k)) return /^(api\/arquivos|img)\/[\w.-]{1,80}$/.test(x) ? x : '';
  return x.startsWith('data:') ? '' : x.slice(0, 20000);
}
function limpar(v, k = '', nivel = 0) {
  if (nivel > 12) throw new Recusa('Alteração em formato inválido.');
  if (Array.isArray(v)) return v.map(x => limpar(x, k, nivel + 1));
  if (!objeto(v)) return campo(k, v);
  const r = {};
  for (const [c, x] of Object.entries(v)) if (/^[\p{L}\p{N} _.:/()-]{1,120}$/u.test(c)) r[c] = limpar(x, c, nivel + 1);
  return r;
}

/* Dia em que cada registro da rotina ficou pronto, marcado pelo servidor ("fch"). É ele que define o mês do relatório e a contagem dos 12 meses.
   Quem mexe em um registro pronto faz ele valer de novo a partir de hoje: a mudança entra no próximo relatório antes de ser apagada. */
export const terminou = (k, x) => k === 'os' ? x.status === 'Concluída' : k === 'chamados' ? ['Encerrado', 'Convertido em OS'].includes(x.status) : k === 'pend' ? x.st !== 'aberta' : true;
export const feitoEm = (k, x) => x.fch || (k === 'os' ? x.concl || x.criada : x.data) || '';
const semMarca = x => { const { fch, ...r } = x; return JSON.stringify(r); };
function carimbar(d, antes, dia = hoje()) {
  const marca = (k, x, a) => { delete x.fch; if (!terminou(k, x)) return; if (!a || !terminou(k, a) || semMarca(a) !== semMarca(x)) x.fch = dia; else if (a.fch) x.fch = a.fch; };
  for (const k of ['os', 'chamados', 'rondas', 'pend']) { const v = new Map((antes[k] ?? []).map(x => [x.id, x])); for (const x of d[k] ?? []) marca(k, x, v.get(x.id)); }
  for (const [i, x] of Object.entries(d.vi ?? {})) if (objeto(x)) marca('vi', x, antes.vi?.[i]);
  return d;
}

/* Prédio novo: só as partes conhecidas entram. */
export function dadosIniciais(d) {
  if (!objeto(d)) throw new Recusa('Cadastro do prédio incompleto.');
  d = limpar(d);
  const r = {};
  for (const k of LISTAS) r[k] = Array.isArray(d[k]) ? d[k].filter(x => objeto(x) && idOk(x.id)) : [];
  for (const k of MAPAS) if (objeto(d[k])) r[k] = d[k];
  for (const k of VALORES) if (d[k] !== undefined) r[k] = d[k];
  r.check = Array.isArray(r.check) ? r.check : []; r.extra = Array.isArray(r.extra) ? r.extra : []; r.seq = Number(r.seq) || 1;
  return carimbar(r, {});
}

function juntar(atual, m, perfil) {
  const z = perfil === 'zelador' ? ZELADOR : null, novos = new Set(Array.isArray(m.novos) ? m.novos : []);
  for (const k of LISTAS) {
    const x = m.listas?.[k];
    if (!objeto(x) || (z && !(k in z.listas)) || (novos.has(k) && atual[k])) continue;
    const lista = Array.isArray(atual[k]) ? atual[k] : [], pos = new Map(lista.map((i, n) => [i.id, n])), campos = z?.listas[k];
    for (const i of Array.isArray(x.ups) ? x.ups : []) {
      if (!objeto(i) || !idOk(i.id)) continue;
      const n = pos.get(i.id);
      if (campos) { if (n !== undefined) for (const c of campos) if (c in i) lista[n][c] = i[c]; }
      else if (n === undefined) { if (k === 'ntf') lista.unshift(i); else lista.push(i); pos.clear(); lista.forEach((y, q) => pos.set(y.id, q)); }
      else if (z && ZELADOR_SO_MUDA[k]) { for (const c of ZELADOR_SO_MUDA[k]) if (c in i) lista[n][c] = i[c]; }
      else if (z && k === 'os') { const o = lista[n]; lista[n] = { ...o, ...i }; for (const c of OS_FIXO) lista[n][c] = o[c]; }
      else lista[n] = i;
    }
    const fora = new Set(!z && Array.isArray(x.del) ? x.del : []);
    let r = lista.filter(i => !fora.has(i.id));
    if (LIMITE[k] && r.length > LIMITE[k]) r = k === 'ntf' ? r.slice(0, LIMITE[k]) : r.slice(-LIMITE[k]);
    atual[k] = r;
  }
  for (const k of MAPAS) {
    if (!objeto(m.mapas?.[k]) || (z && !z.mapas.includes(k))) continue;
    atual[k] = objeto(atual[k]) ? atual[k] : {};
    for (const [i, v] of Object.entries(m.mapas[k])) if (/^[\w-]{1,32}$/.test(i)) { if (v === null) { if (!z) delete atual[k][i]; } else atual[k][i] = v; }
  }
  for (const k of VALORES) {
    if (m.valores?.[k] === undefined || (z && !z.valores.includes(k)) || (novos.has(k) && atual[k] !== undefined)) continue;
    atual[k] = k === 'seq' ? Math.max(Number(atual.seq) || 1, Number(m.valores.seq) || 1) : m.valores[k];
  }
  return atual;
}

export async function gravarAlteracoes(u, predioId, m) {
  if (!objeto(m)) throw new Recusa('Alteração em formato inválido.');
  const limpo = limpar(m);
  return transacao(async c => {
    const p = await uma('SELECT * FROM predios WHERE id = ? FOR UPDATE', [predioId], c);
    const dados = carimbar(juntar(lerJson(p.dados), limpo, u.perfil), lerJson(p.dados)), nome = txt(dados.nome) || p.nome;
    dados.nome = nome;
    const texto = JSON.stringify(dados);
    if (texto.length > 14e6) throw new Recusa('Este prédio chegou ao limite de registros. Fale com a equipe.', 413);
    const tk = dados.pub?.on && typeof dados.pub.tk === 'string' && /^[a-z0-9]{16,40}$/.test(dados.pub.tk) ? dados.pub.tk : null;
    if (tk && await uma('SELECT 1 AS s FROM predios WHERE token_publico = ? AND id <> ?', [tk, predioId], c)) throw new Recusa('Gere um novo link para o painel do condômino.', 409);
    await c.query('UPDATE predios SET dados = ?, nome = ?, token_publico = ?, versao = versao + 1 WHERE id = ?', [texto, nome, tk, predioId]);
    return p.versao + 1;
  });
}

/* Torres: tabela própria, porque o preço sai daqui. */
export function lerTorres(l) {
  if (!Array.isArray(l) || !l.length || l.length > 40) throw new Recusa('Informe de 1 a 40 torres.');
  const ids = new Set();
  return l.map((t, i) => {
    const unidades = Number(t?.unid), id = String(t?.id ?? '');
    if (!Number.isInteger(unidades) || unidades < 1 || unidades > 5000) throw new Recusa(`Informe as unidades da ${txt(t?.nome, 80) || 'torre ' + (i + 1)}.`);
    if (!idOk(id) || ids.has(id)) throw new Recusa('Torre inválida ou repetida.');
    ids.add(id);
    return { id, nome: txt(t.nome, 80) || 'Torre ' + (i + 1), unidades, pavimentos: Math.max(0, Math.min(200, Math.trunc(Number(t.pav)) || 0)) };
  });
}
export async function gravarTorres(predioId, torres, c) {
  await c.query('DELETE FROM torres WHERE predio_id = ?', [predioId]);
  await c.query('INSERT INTO torres (id, predio_id, ordem, nome, unidades, pavimentos) VALUES ?', [torres.map((t, i) => [t.id, predioId, i, t.nome, t.unidades, t.pavimentos])]);
}

export async function montarPredio(p, { pessoas = [], situacao = 'Ativa' } = {}) {
  const tw = (await linhas('SELECT * FROM torres WHERE predio_id = ? ORDER BY ordem', [p.id])).map(t => ({ id: t.id, nome: t.nome, unid: t.unidades, pav: t.pavimentos }));
  return { ...lerJson(p.dados), id: p.id, cid: p.cliente_id, nome: p.nome, codigo: p.codigo, _v: p.versao, tw, torres: tw.length, aptos: tw.reduce((a, t) => a + t.unid, 0),
    criado: p.criado_em.slice(0, 10), lib: p.liberado_em?.slice(0, 10) ?? '', relf: p.relatorio_falha ?? '', ass: { plano: 'Por torre', valor: '', venc: '', st: p.liberado_em ? situacao : 'Aguardando liberação' }, pessoas };
}

/* O zelador recebe o que usa no dia a dia. Contratos, laudos, reformas, fornecedores e custos de terceiros não saem do servidor para ele. */
export function paraZelador(b) {
  const { pub, ...r } = b;
  if (r.ncfg) r.ncfg = { ...r.ncfg, emails: [], sindEmail: '' };
  /* Reclamação de morador é assunto da administração: o zelador só vê o que virou serviço, sem nome, unidade nem contato. */
  r.chamados = (b.chamados ?? []).filter(c => !c.mor || c.os).map(c => { if (!c.mor) return c; const { contato, ...x } = c; return { ...x, autor: 'Morador' }; });
  return { ...r, ntf: (b.ntf ?? []).filter(n => !n.mor).map(n => ({ ...n, to: [] })), docs: [], forn: [], reformas: [], isph: {}, regm: {}, os: (b.os ?? []).map(o => { if (o.resp === 'Zelador') return o; const { custo, ...x } = o; return x; }) };
}

/* Últimas manutenções de cada equipamento, para o morador: data, serviço e quem fez. Mesma conta de histPub, no index.html.
   O número do apartamento sai do título, e o zelador aparece sem o nome dele. */
const semUnidade = s => txt(s, 300).replace(/\b(aptos?|apartamentos?|ap|unidades?)\b\.?\s*(n[º°o]?\.?\s*)?\d+[\w-]*/gi, '$1');
function historicoPublico(d) {
  const h = (d.os ?? []).filter(o => o.status === 'Concluída' && o.concl && o.sis).map(o => ({ sis: o.sis, d: o.concl, t: o.tipo, s: semUnidade(o.titulo), q: o.resp === 'Zelador' ? 'Equipe do prédio (zelador)' : txt(o.rel?.tec || o.resp).replace(/^A definir$/, ''), p: o.plano || '' }));
  for (const p of d.plano ?? []) if (p.ultima && !h.some(x => x.p === p.id && x.d >= p.ultima)) h.push({ sis: p.sis, d: p.ultima, t: 'Preventiva', s: p.ativ, q: '', p: p.id });
  const n = {};
  return h.sort((a, c) => c.d.localeCompare(a.d)).filter(x => (n[x.sis] = (n[x.sis] ?? 0) + 1) <= 8);
}

/* Reclamação do morador, sem senha: vira um chamado e um aviso para a administração. */
const TIPOS_RECLAMACAO = ['Não está funcionando', 'Vazamento ou infiltração', 'Barulho ou cheiro estranho', 'Sujeira ou má conservação', 'Risco de acidente', 'Outro problema'];
const POR_DIA = 40;
export const recebeReclamacao = p => lerJson(p.dados).pub?.rec !== false;
export function lerReclamacao(b) {
  const r = { tipo: TIPOS_RECLAMACAO.includes(b.tipo) ? b.tipo : 'Outro problema', desc: txt(b.desc, 1500), local: txt(b.local, 120), sis: idOk(b.sis) ? b.sis : '', nome: txt(b.nome, 80), unidade: txt(b.unidade, 60), contato: txt(b.contato, 120) };
  if (r.desc.length < 5) throw new Recusa('Conte em poucas palavras o que você viu.');
  return r;
}
export async function gravarReclamacao(predioId, r, { id, prot, fotos, administradora }) {
  return transacao(async c => {
    const p = await uma('SELECT * FROM predios WHERE id = ? FOR UPDATE', [predioId], c), d = lerJson(p.dados), s = (d.sistemas ?? []).find(x => x.id === r.sis);
    if (!s && r.local.length < 2) throw new Recusa('Informe onde fica o problema.');
    d.chamados = Array.isArray(d.chamados) ? d.chamados : [];
    if (d.chamados.filter(x => x.mor && x.data === hoje()).length >= POR_DIA) throw new Recusa('O prédio já recebeu muitas reclamações hoje. Fale direto com a administração.', 429);
    const nome = s ? s.nome : r.local, prio = r.tipo === 'Risco de acidente' ? 'Alta' : 'Média';
    const ch = { id, data: hoje(), mor: 'sim', prot, titulo: `${r.tipo}: ${nome}`, local: s ? s.local || s.nome : r.local, sis: s?.id ?? '', desc: r.desc, prio, autor: ['Morador', r.unidade, r.nome].filter(Boolean).join(' · '), contato: r.contato, fotos, status: 'Novo', os: '' };
    d.chamados.push(ch);
    const C = d.ncfg ?? {}, quer = C.ev?.chamado !== false;
    if (quer) {
      const to = [...(C.sind !== false ? [['Síndico', 'app']] : []), ...(administradora && C.adm !== false ? [[administradora, 'app']] : []), ['WL Educação (administrador geral)', 'painel']];
      d.ntf = [{ id: 'n' + id, bid: predioId, mor: 'sim', ev: 'chamado', titulo: 'Reclamação de morador: ' + ch.titulo, txt: r.desc.slice(0, 300), prio, dt: new Date().toISOString(), to, lido: [] }, ...(d.ntf ?? [])].slice(0, LIMITE.ntf);
    }
    const texto = JSON.stringify(d);
    if (texto.length > 14e6) throw new Recusa('Não foi possível registrar agora. Fale direto com a administração.', 413);
    await c.query('UPDATE predios SET dados = ?, versao = versao + 1 WHERE id = ?', [texto, predioId]);
    return { ch, nome: p.nome, emails: quer && C.email !== false ? [...new Set([...(Array.isArray(C.emails) ? C.emails : []), C.sindEmail].map(x => txt(x).toLowerCase()).filter(emailOk))].slice(0, 5) : null };
  });
}

/* Página do morador: só o que ela mostra, sem dados de moradores, fotos ou valores. Empresas e executores só com a opção "ult" ligada. */
export function retratoPublico(p) {
  const d = lerJson(p.dados), P = d.pub ?? {}, ult = P.ult !== false, rec = P.rec !== false;
  return {
    id: 'publico', nome: p.nome, pub: { on: true, tk: p.token_publico, isp: !!P.isp, reg: !!P.reg, mes: !!P.mes, docs: !!P.docs, ult, rec },
    hist: ult ? historicoPublico(d) : [],
    sistemas: (d.sistemas ?? []).map(s => ({ id: s.id, cat: s.cat, nome: P.mes || ult || rec ? s.nome : '', local: ult || rec ? s.local ?? '' : '' })),
    plano: (d.plano ?? []).map(r => ({ id: r.id, sis: r.sis, ativ: P.mes ? r.ativ : '', freq: r.freq, ultima: r.ultima, base: r.base, hab: r.hab ? 'sim' : '', resp: r.resp === 'Zelador' ? 'Zelador' : 'Empresa' })),
    docs: (d.docs ?? []).map(x => ({ id: x.id, cat: x.cat, tipo: P.docs ? x.tipo : '', emissao: x.emissao, validade: x.validade, dias: x.dias })),
    isph: P.isp ? d.isph ?? {} : {}, regm: P.reg ? d.regm ?? {} : {}
  };
}
