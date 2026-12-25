/* Dados de cada prédio. O navegador manda só o que mudou; o servidor confere o que cada perfil pode mudar e junta. */
import { linhas, transacao, uma } from './banco.mjs';
import { idOk, Recusa, txt } from './seguranca.mjs';

const LISTAS = ['sistemas', 'plano', 'os', 'chamados', 'forn', 'docs', 'reformas', 'rondas', 'pend', 'zonas', 'ntf'];
const MAPAS = ['vi', 'isph', 'regm'];
const VALORES = ['check', 'ref', 'extra', 'seq', 'ncfg', 'pub', 'offEq', 'lastBk', 'nome', 'cliente', 'endereco', 'andares', 'subsolos', 'ano', 'sindico', 'zelador'];
const LIMITE = { rondas: 1500, ntf: 200 };
/* O zelador registra o serviço; não muda plano, cadastro nem apaga nada. */
const ZELADOR = { listas: { rondas: null, chamados: null, os: null, pend: null, ntf: null, plano: ['ultima'], sistemas: ['qtd', 'local'] }, mapas: MAPAS, valores: ['seq'] };

export const lerJson = t => JSON.parse(t, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
const objeto = v => !!v && typeof v === 'object' && !Array.isArray(v);
/* Arquivo entra só pelo envio de arquivos, que confere o conteúdo. Aqui nada embutido passa. */
const semEmbutidos = v => lerJson(JSON.stringify(v, (k, x) => (typeof x === 'string' && x.startsWith('data:') ? '' : x)));

/* Prédio novo: só as partes conhecidas entram. */
export function dadosIniciais(d) {
  if (!objeto(d)) throw new Recusa('Cadastro do prédio incompleto.');
  d = semEmbutidos(d);
  const r = {};
  for (const k of LISTAS) r[k] = Array.isArray(d[k]) ? d[k].filter(x => objeto(x) && idOk(x.id)) : [];
  for (const k of MAPAS) if (objeto(d[k])) r[k] = d[k];
  for (const k of VALORES) if (d[k] !== undefined) r[k] = d[k];
  r.check = Array.isArray(r.check) ? r.check : []; r.extra = Array.isArray(r.extra) ? r.extra : []; r.seq = Number(r.seq) || 1;
  return r;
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
      else lista[n] = i;
    }
    const fora = new Set(!z && Array.isArray(x.del) ? x.del : []);
    let r = lista.filter(i => !fora.has(i.id));
    if (LIMITE[k] && r.length > LIMITE[k]) r = k === 'ntf' ? r.slice(0, LIMITE[k]) : r.slice(-LIMITE[k]);
    atual[k] = r;
  }
  for (const k of MAPAS) {
    if (!objeto(m.mapas?.[k])) continue;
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
  const limpo = semEmbutidos(m);
  return transacao(async c => {
    const p = await uma('SELECT * FROM predios WHERE id = ? FOR UPDATE', [predioId], c);
    const dados = juntar(lerJson(p.dados), limpo, u.perfil), nome = txt(dados.nome) || p.nome;
    dados.nome = nome;
    const texto = JSON.stringify(dados);
    if (texto.length > 14e6) throw new Recusa('Este prédio chegou ao limite de registros. Fale com a equipe.', 413);
    const tk = dados.pub?.on && /^[a-z0-9]{16,40}$/.test(dados.pub.tk ?? '') ? dados.pub.tk : null;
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
    criado: p.criado_em.slice(0, 10), lib: p.liberado_em?.slice(0, 10) ?? '', ass: { plano: 'Por torre', valor: '', venc: '', st: p.liberado_em ? situacao : 'Aguardando liberação' }, pessoas };
}

/* Painel do condômino: só o que a página mostra, sem nomes de pessoas, fotos, valores ou empresas. */
export function retratoPublico(p) {
  const d = lerJson(p.dados), P = d.pub ?? {};
  return {
    id: 'publico', nome: p.nome, pub: { on: true, tk: p.token_publico, isp: !!P.isp, reg: !!P.reg, mes: !!P.mes, docs: !!P.docs },
    sistemas: (d.sistemas ?? []).map(s => ({ id: s.id, cat: s.cat, nome: P.mes ? s.nome : '' })),
    plano: (d.plano ?? []).map(r => ({ id: r.id, sis: r.sis, ativ: P.mes ? r.ativ : '', freq: r.freq, ultima: r.ultima, base: r.base, hab: r.hab ? 'sim' : '', resp: r.resp === 'Zelador' ? 'Zelador' : 'Empresa' })),
    docs: (d.docs ?? []).map(x => ({ id: x.id, cat: x.cat, tipo: P.docs ? x.tipo : '', emissao: x.emissao, validade: x.validade, dias: x.dias })),
    isph: P.isp ? d.isph ?? {} : {}, regm: P.reg ? d.regm ?? {} : {}
  };
}
