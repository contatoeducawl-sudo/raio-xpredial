/* Relatórios por e-mail e limpeza da rotina antiga.
   Toda segunda, cada prédio recebe um PDF com o que foi registrado na semana anterior; todo mês, um do mês anterior; em janeiro, um do ano anterior.
   Passados 12 meses, a rotina do mês sai do banco, com as fotos. Travas: só depois que o relatório do mês e o do ano foram aceitos pelo e-mail,
   e, na primeira vez de cada prédio, só 10 dias depois do lembrete. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { RAIZ } from './config.mjs';
import { agora, hoje, linhas, pool, registrar, transacao, uma } from './banco.mjs';
import { apagarSoltos, lerArquivo } from './arquivos.mjs';
import { avisar, enviadoEm, ligado, mandar } from './correio.mjs';
import { feitoEm, lerJson, terminou } from './predios.mjs';

export const MESES_GUARDA = 12, DIAS_LEMBRETE = 10;
const NOMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/* Período: aaaa (ano), aaaa-mm (mês) ou aaaa-mm-dd (semana que começa nessa segunda). */
const TIPO = { 4: 'anual', 7: 'mensal', 10: 'semanal' }, tipoDe = p => TIPO[p.length];
const maisDias = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const segundaDe = d => maisDias(d, -((new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7));
export const nomeDoPeriodo = p => p.length === 4 ? p : p.length === 10 ? `${br(p)} a ${br(maisDias(p, 6))}` : `${NOMES[p.slice(5) - 1]} de ${p.slice(0, 4)}`;
const maisMes = (m, n) => { const t = Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
/* O dia só vira às 3h: o que estava sendo gravado à meia-noite entra no relatório certo. */
const diaAtual = () => hoje(-0.125), mesAtual = () => diaAtual().slice(0, 7);
const br = d => /^\d{4}-\d\d-\d\d/.test(d ?? '') ? d.slice(0, 10).split('-').reverse().join('/') : '—';
const lista = x => Array.isArray(x) ? x : [];

/* ---------- o que entra em cada período ---------- */
export function doPeriodo(d, periodo) {
  const fim = periodo.length === 10 && maisDias(periodo, 6), no = x => fim ? String(x ?? '').slice(0, 10) >= periodo && String(x ?? '').slice(0, 10) <= fim : String(x ?? '').startsWith(periodo), ord = f => (a, b) => String(f(a)).localeCompare(String(f(b)));
  const nome = new Map(lista(d.sistemas).map(s => [s.id, s.nome]));
  return {
    rondas: lista(d.rondas).filter(r => no(feitoEm('rondas', r))).sort(ord(r => `${r.data} ${r.ini || r.hora}`)),
    os: lista(d.os).filter(o => terminou('os', o) && no(feitoEm('os', o))).sort(ord(o => o.concl || o.criada)),
    abertas: lista(d.os).filter(o => !terminou('os', o)).sort(ord(o => o.prazo || '9')),
    chamados: lista(d.chamados).filter(c => no(c.data) || terminou('chamados', c) && no(feitoEm('chamados', c))).sort(ord(c => c.data)),
    vi: Object.entries(d.vi ?? {}).filter(([, v]) => v && no(feitoEm('vi', v)) && (v.obs || lista(v.fotos).length || v.fch)).map(([id, v]) => ({ ...v, nome: nome.get(id) ?? 'Sistema' })),
    docs: lista(d.docs).filter(x => x.validade && x.validade <= hoje(60)).sort(ord(x => x.validade)), nome
  };
}
const vazio = r => !r.rondas.length && !r.os.length && !r.chamados.length && !r.vi.length;

/* ---------- PDF ---------- */
let J;
/* A mesma biblioteca que o site usa, sem dependência nova. */
function novoPdf() {
  if (!J) { const m = { exports: {} }; new Function('module', 'exports', readFileSync(path.join(RAIZ, 'vendor', 'jspdf.umd.min.js'), 'utf8'))(m, m.exports); J = m.exports.jsPDF; }
  return new J({ unit: 'mm', format: 'a4', compress: true });
}
let logo;
const lerLogo = () => logo ??= /const RXLOGO='([^']+)'/.exec(readFileSync(path.join(RAIZ, 'index.html'), 'utf8'))?.[1] ?? '';
const AZUL = [13, 34, 54], AMARELO = [255, 214, 0], CINZA = [96, 104, 114], TEXTO = [25, 30, 36], CLARO = [244, 245, 247], LINHA = [218, 222, 227], VERDE = [47, 158, 90], VERMELHO = [201, 64, 58], LARANJA = [180, 105, 10];
/* As letras do PDF são as latinas; o que não existe nelas sai. */
const limpo = t => String(t ?? '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/•/g, '-').replace(/…/g, '...').replace(/\r/g, '').replace(/[^\n\x20-\x7e\xa0-\xff]/g, '');

/* Fotos por arquivo de e-mail: acima disto, o relatório sai em partes. */
const LIMITE_PARTE = 11e6;
class Relatorio {
  constructor(predio, titulo, limite) { Object.assign(this, { predio, titulo, limite, partes: [], extras: [], peso: 0 }); this.abrir(); }
  abrir() { this.d = novoPdf(); this.d.setLineHeightFactor(1.4); this.peso = 0; this.topo(); }
  letra(t, negrito = false, cor = TEXTO) { this.d.setFont('helvetica', negrito ? 'bold' : 'normal'); this.d.setFontSize(t); this.d.setTextColor(...cor); }
  topo() {
    const d = this.d; d.setFillColor(...AZUL); d.rect(0, 0, 210, 18, 'F'); d.setFillColor(...AMARELO); d.rect(0, 18, 210, 1.2, 'F');
    if (lerLogo()) d.addImage(lerLogo(), 'PNG', 16, 4, 10, 10, 'logo');
    this.letra(10, true, AMARELO); d.text('RAIO-X PREDIAL', 29, 9); this.letra(7.5, false, [200, 210, 220]); d.text('Gestão de manutenção predial', 29, 13.2); d.text(limpo(this.titulo), 194, 13.2, { align: 'right' });
    this.letra(9, true, [255, 255, 255]); d.text(d.splitTextToSize(limpo(this.predio), 95)[0] ?? '', 194, 9, { align: 'right' }); this.y = 29;
  }
  cabe(h) { if (this.y + h > 278) { this.d.addPage(); this.topo(); } }
  texto(t, { tam = 9.5, negrito, cor, x = 16, depois = 1.5, junto = 0 } = {}) {
    const alt = tam * 0.494; if (junto) this.cabe(junto); this.letra(tam, negrito, cor);
    for (const l of this.d.splitTextToSize(limpo(t), 194 - x)) { this.cabe(alt); this.letra(tam, negrito, cor); this.d.text(l, x, this.y); this.y += alt; }
    this.y += depois;
  }
  secao(t) { this.cabe(24); this.y += 4; this.d.setFillColor(...AMARELO); this.d.rect(16, this.y - 4.2, 2.2, 5.6, 'F'); this.letra(11.5, true, AZUL); this.d.text(limpo(t).toUpperCase(), 21, this.y); this.d.setDrawColor(...LINHA); this.d.line(16, this.y + 2.8, 194, this.y + 2.8); this.y += 9; }
  /* Título de cada registro, com a cor da situação ao lado. */
  item(t, sub, cor = VERDE) {
    this.letra(10, true); const T = this.d.splitTextToSize(limpo(t), 170); this.letra(8.5); const S = sub ? this.d.splitTextToSize(limpo(sub), 170) : [], h = T.length * 4.9 + S.length * 4.2 + 3.4;
    this.cabe(h + 6); this.d.setFillColor(...CLARO); this.d.rect(16, this.y - 4, 178, h, 'F'); this.d.setFillColor(...cor); this.d.rect(16, this.y - 4, 1.6, h, 'F');
    this.letra(10, true); this.d.text(T, 20.5, this.y + .6); this.letra(8.5, false, CINZA); if (S.length) this.d.text(S, 20.5, this.y + .6 + T.length * 4.9); this.y += h + 1.6;
  }
  numeros(l) {
    const w = (178 - 3 * (l.length - 1)) / l.length; this.cabe(24);
    l.forEach(([n, t, cor = AZUL], i) => { const x = 16 + i * (w + 3); this.d.setFillColor(...CLARO); this.d.rect(x, this.y, w, 18, 'F'); this.d.setFillColor(...cor); this.d.rect(x, this.y, 1.6, 18, 'F'); this.letra(15, true, cor); this.d.text(String(n), x + 5, this.y + 8.5); this.letra(7.8, false, CINZA); this.d.text(this.d.splitTextToSize(t, w - 7).slice(0, 2), x + 5, this.y + 13); });
    this.y += 25;
  }
  tabela(cab, L, W) {
    const linha = (c, topo) => { this.letra(topo ? 8.5 : 9, topo); const C = c.map((t, i) => this.d.splitTextToSize(limpo(t), W[i] - 4)), h = Math.max(...C.map(x => x.length)) * 4.4 + 2.6; const antes = this.d.getNumberOfPages(); this.cabe(h); if (!topo && this.d.getNumberOfPages() > antes) linha(cab, true);
      if (topo) { this.d.setFillColor(...AZUL); this.d.rect(16, this.y - 4, 178, h, 'F'); } let x = 16; this.letra(topo ? 8.5 : 9, topo, topo ? [255, 255, 255] : TEXTO); C.forEach((t, i) => { this.d.text(t, x + 2, this.y); x += W[i]; }); this.d.setDrawColor(...LINHA); this.d.line(16, this.y - 4 + h, 194, this.y - 4 + h); this.y += h; };
    linha(cab, true); L.forEach(l => linha(l)); this.y += 3;
  }
  async fotos(urls) {
    let col = 0, alt = 0; const w = 55.3;
    for (const url of lista(urls)) {
      const id = /^api\/arquivos\/([\w-]+)$/.exec(url)?.[1]; if (!id) continue;
      const a = await uma('SELECT * FROM arquivos WHERE id = ?', [id]), b = a && await lerArquivo(a).catch(() => null);
      if (!b) { this.texto('Foto não encontrada no servidor.', { tam: 8, cor: CINZA }); continue; }
      const tipo = { 'image/jpeg': 'JPEG', 'image/png': 'PNG' }[a.tipo]; let h = 0;
      try { if (tipo) { const p = this.d.getImageProperties(new Uint8Array(b)); h = Math.min(w * p.height / p.width, 72); if (!(h > 0)) h = 0; else h = { h, w: h * p.width / p.height }; } } catch { h = 0; }
      /* Formato que o PDF não aceita vai como anexo, para nada se perder. */
      if (!h) { const n = `anexo-${this.extras.length + 1}.${{ 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf', 'image/png': 'png' }[a.tipo] ?? 'jpg'}`; this.extras.push({ filename: n, content: b, contentType: a.tipo }); this.texto(`Arquivo separado: ${n}`, { tam: 8, cor: CINZA }); continue; }
      if (this.peso && this.peso + b.length > this.limite) { this.y += alt; col = 0; alt = 0; this.texto('Continua na próxima parte.', { tam: 8, cor: CINZA }); this.fechar(); this.abrir(); this.texto('Continuação das fotos do registro anterior.', { tam: 8, cor: CINZA, depois: 3 }); }
      if (!col) this.cabe(h.h + 4); else if (this.y + h.h > 278) { col = 0; this.d.addPage(); this.topo(); alt = 0; }
      const x = 16 + col * (w + 6); this.d.addImage(new Uint8Array(b), tipo, x + (w - h.w) / 2, this.y - 2, h.w, h.h, id); this.peso += b.length; alt = Math.max(alt, h.h + 4);
      if (++col === 3) { col = 0; this.y += alt; alt = 0; }
    }
    if (col) this.y += alt; if (lista(urls).length) this.y += 2;
  }
  fechar() { this.partes.push(this.d); }
  terminar(lateral = '') {
    this.fechar();
    return this.partes.map((d, i) => {
      const n = d.getNumberOfPages(), parte = this.partes.length > 1 ? `Parte ${i + 1} de ${this.partes.length} · ` : '';
      for (let k = 1; k <= n; k++) { d.setPage(k); d.setDrawColor(...LINHA); d.line(16, 283, 194, 283); d.setFont('helvetica', 'normal'); d.setFontSize(6.8); d.setTextColor(...CINZA); d.text('Relatório de caráter gerencial e auxiliar. Não substitui inspeções, laudos ou serviços de profissionais legalmente habilitados.', 16, 287); d.setFontSize(7.6); d.text(`Raio-X Predial · WL Educação, Tecnologia e Inovação Ltda · gerado em ${br(hoje())}`, 16, 291.5); d.text(`${parte}Página ${k} de ${n}`, 194, 291.5, { align: 'right' }); }
      /* Na margem esquerda, na vertical: que relatório é, quem baixou ou recebeu e quando. Igual ao pdfPronto do index.html. */
      const marca = () => { d.setFont('helvetica', 'normal'); d.setFontSize(5.8); d.setTextColor(140, 146, 154); }; marca(); const L = d.splitTextToSize(limpo(lateral), 246);
      for (let k = 1; k <= n; k++) { d.setPage(k); marca(); L.forEach((l, i) => d.text(l, 7.5 + i * 2.6, 276, { angle: 90 })); }
      return Buffer.from(d.output('arraybuffer'));
    });
  }
}
const respira = () => new Promise(r => setImmediate(r));

const situacao = o => o.rel?.sit || o.status;
const corDe = s => /Pendente/i.test(s) ? VERMELHO : /parcial|Aberta|andamento|Novo|análise/i.test(s) ? LARANJA : VERDE;
async function detalhes(R, r) {
  if (r.rondas.length) {
    R.secao('Rondas do zelador');
    for (const x of r.rondas) {
      await respira(); const res = lista(x.res), ruim = res.filter(i => !i.ok), bom = res.filter(i => i.ok);
      R.item(`${br(x.data)} · Ronda de ${x.turno === 'tarde' ? 'fechamento' : 'abertura'}`, `${x.autor || 'Zelador'} · ${String(x.ini || x.hora || '').slice(0, 5)} às ${String(x.hora ?? '').slice(0, 5)} · ${res.length} itens, ${ruim.length ? `${ruim.length} com problema` : 'todos sem problema'}`, ruim.length ? VERMELHO : VERDE);
      for (const i of ruim) { R.texto(`Problema: ${i.it}${i.h ? ` (${String(i.h).slice(0, 5)})` : ''}${i.obs ? `. ${i.obs}` : ''}`, { negrito: true, cor: VERMELHO, x: 20 }); await R.fotos(i.fotos); }
      if (bom.length) R.texto('Sem problema: ' + bom.map(i => `${i.it}${i.h ? ` (${String(i.h).slice(0, 5)})` : ''}${i.obs ? `, ${i.obs}` : ''}`).join('; ') + '.', { tam: 8.5, cor: CINZA, x: 20, depois: 2.5 });
      for (const i of bom) await R.fotos(i.fotos);
      R.y += 1.5;
    }
  }
  if (r.os.length) {
    R.secao('Serviços concluídos');
    for (const o of r.os) {
      await respira(); const l = o.rel ?? {};
      R.item(`${o.num} · ${o.titulo}`, [`${o.tipo}`, `prioridade ${String(o.prio ?? '').toLowerCase()}`, r.nome.get(o.sis), `feito em ${br(l.data || o.concl)}`, l.tec || o.resp, situacao(o), Number(o.custo) ? `R$ ${Number(o.custo).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''].filter(Boolean).join(' · '), corDe(situacao(o)));
      if (l.prof || l.reg || l.art) R.texto([l.prof && `Profissional: ${l.prof}`, l.reg && `registro ${l.reg}`, l.art && `ART, RRT ou TRT ${l.art}`, l.validade && `validade ${br(l.validade)}`].filter(Boolean).join(' · '), { x: 20 });
      for (const [t, v] of [['Serviço realizado', l.feito], ['O que foi encontrado', l.ocorr], ['Materiais e peças', l.mat], ['Descrição', o.notas]]) if (v) R.texto(`${t}: ${v}`, { x: 20 });
      await R.fotos(l.fotos); R.y += 1.5;
    }
  }
  if (r.chamados.length) {
    R.secao('Chamados');
    for (const c of r.chamados) {
      await respira(); R.item(c.titulo, [`aberto em ${br(c.data)}`, c.local, c.autor, `prioridade ${String(c.prio ?? '').toLowerCase()}`, c.status].filter(Boolean).join(' · '), corDe(c.status));
      if (c.desc) R.texto(c.desc, { x: 20 }); await R.fotos(c.fotos); R.y += 1.5;
    }
  }
  if (r.vi.length) {
    R.secao('Levantamentos');
    for (const v of r.vi) { await respira(); R.item(v.nome, [`registrado em ${br(v.data)}`, v.por, `estado: ${v.est}`].filter(Boolean).join(' · '), v.est === 'Ruim' ? VERMELHO : v.est === 'Bom' ? VERDE : LARANJA); if (v.obs) R.texto(v.obs, { x: 20 }); await R.fotos(v.fotos); }
  }
}
function pendencias(R, r) {
  if (r.abertas.length) { R.secao('Serviços em aberto hoje'); R.tabela(['OS', 'Serviço', 'Responsável', 'Prazo'], r.abertas.map(o => [o.num, o.titulo, o.resp, br(o.prazo)]), [24, 88, 42, 24]); }
  if (r.docs.length) { R.secao('Documentos vencidos ou a vencer em 60 dias'); R.tabela(['Documento', 'Validade', 'Situação'], r.docs.map(x => [x.tipo, br(x.validade), x.validade < hoje() ? 'Vencido' : 'A vencer']), [118, 30, 30]); }
}
const somas = r => [[r.rondas.length, 'rondas'], [r.os.length, 'serviços concluídos', VERDE], [r.chamados.length, 'chamados', LARANJA], [r.rondas.reduce((a, x) => a + lista(x.res).filter(i => !i.ok).length, 0), 'problemas nas rondas', VERMELHO]];

const horaCerta = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(', ', ' às ');
/* "para": "baixado por Fulano (Condomínio)" ou "enviado para Cliente".
   Devolve os PDFs (um ou mais, conforme o peso das fotos) e os arquivos que não cabem em PDF. */
export async function gerar(p, periodo, para, limite = LIMITE_PARTE) {
  const d = lerJson(p.dados), ano = periodo.length === 4, r = doPeriodo(d, periodo), titulo = `Relatório ${tipoDe(periodo)} · ${nomeDoPeriodo(periodo)}`, R = new Relatorio(p.nome, titulo, limite);
  R.texto(`Relatório ${periodo.length === 7 ? '' : tipoDe(periodo) + ' '}de ${nomeDoPeriodo(periodo)}`, { tam: 18, negrito: true, cor: AZUL, depois: 1 });
  R.texto([p.nome, d.endereco].filter(Boolean).join(' · '), { cor: CINZA, depois: 4 });
  R.numeros(somas(r));
  if (vazio(r)) R.texto(`Nenhum registro foi feito ${periodo.length === 10 ? 'na semana de' : 'em'} ${nomeDoPeriodo(periodo)}.`, { depois: 4 });
  if (!ano) await detalhes(R, r);
  else if (!vazio(r)) {
    R.secao('Mês a mês'); const M = Array.from({ length: 12 }, (_, i) => `${periodo}-${String(i + 1).padStart(2, '0')}`).map(m => [m, doPeriodo(d, m)]).filter(([, x]) => !vazio(x));
    const custo = l => l.reduce((a, o) => a + (Number(o.custo) || 0), 0), reais = v => 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    R.tabela(['Mês', 'Rondas', 'Problemas', 'Serviços', 'Chamados', 'Gasto'], [...M.map(([m, x]) => [NOMES[m.slice(5) - 1], ...[0, 3, 1, 2].map(i => String(somas(x)[i][0])), reais(custo(x.os))]), ['Total do ano', ...[0, 3, 1, 2].map(i => String(somas(r)[i][0])), reais(custo(r.os))]], [42, 24, 26, 26, 26, 34]);
    R.texto('As fotos e o detalhe de cada item estão nos relatórios mensais já enviados.', { tam: 8.5, cor: CINZA });
    for (const [m, x] of M) {
      await respira(); R.secao(nomeDoPeriodo(m));
      const ruins = x.rondas.flatMap(q => lista(q.res).filter(i => !i.ok).map(i => [br(q.data), i.it, i.obs || '-']));
      if (ruins.length) { R.texto('Problemas nas rondas', { negrito: true, depois: 2.5, junto: 20 }); R.tabela(['Data', 'Item', 'O que foi encontrado'], ruins, [24, 74, 80]); }
      if (x.os.length) { R.texto('Serviços concluídos', { negrito: true, depois: 2.5, junto: 20 }); R.tabela(['Data', 'Serviço', 'Executado por', 'Situação', 'Custo'], x.os.map(o => [br(o.rel?.data || o.concl), `${o.num} · ${o.titulo}`, o.rel?.tec || o.resp, situacao(o), Number(o.custo) ? reais(Number(o.custo)) : '-']), [24, 66, 36, 26, 26]); }
      if (x.chamados.length) { R.texto('Chamados', { negrito: true, depois: 2.5, junto: 20 }); R.tabela(['Data', 'Chamado', 'Local', 'Situação'], x.chamados.map(c => [br(c.data), c.titulo, c.local || '-', c.status]), [24, 76, 44, 34]); }
      if (x.vi.length) { R.texto('Levantamentos', { negrito: true, depois: 2.5, junto: 20 }); R.tabela(['Data', 'Sistema', 'Estado', 'Observação'], x.vi.map(v => [br(v.data), v.nome, v.est, v.obs || '-']), [24, 56, 24, 74]); }
    }
  }
  pendencias(R, r);
  return { pdfs: R.terminar(`Relatório ${tipoDe(periodo)} de manutenção ${para} em ${horaCerta()} · Gerado pelo sistema Raio-X Predial · WL Educação, Tecnologia e Inovação Ltda · CNPJ 70.294.051/0001-59`), extras: R.extras };
}
const arquivoDe = (p, periodo, i, n) => `Relatorio ${periodo.length === 10 ? 'semana ' : ''}${periodo} ${p.nome}${n > 1 ? ` parte ${i + 1}` : ''}.pdf`.normalize('NFD').replace(/[^\w .-]/g, '');
export { arquivoDe };

/* ---------- envio ---------- */
export const chaveDe = (predioId, periodo) => `relatorio:${predioId}:${periodo}`;
/* As mensagens de um relatório, uma por grupo de arquivos. */
async function montarEnvio(p, cli, periodo) {
  const { pdfs, extras } = await gerar(p, periodo, `enviado para ${cli.nome}`), tipo = tipoDe(periodo);
  /* Os arquivos soltos seguem em grupos do mesmo tamanho. */
  const grupos = pdfs.map((b, i) => [{ filename: arquivoDe(p, periodo, i, pdfs.length), content: b, contentType: 'application/pdf' }]); let peso = LIMITE_PARTE;
  for (const x of extras) { if (peso + x.content.length > LIMITE_PARTE) { grupos.push([]); peso = 0; } grupos.at(-1).push(x); peso += x.content.length; }
  const aberto = fimDoPeriodo(periodo) >= hoje() ? `, com o que foi registrado até ${br(hoje())}` : '';
  return grupos.map((anexos, i) => {
    const parte = grupos.length > 1 ? ` (${i + 1} de ${grupos.length})` : '';
    return { anexos, parte: `${i + 1}-${grupos.length}`, assunto: `Relatório ${tipo} de ${nomeDoPeriodo(periodo)}: ${p.nome}${parte}`,
      texto: `Olá, ${cli.resp || cli.nome}.\n\nSegue em anexo o relatório ${tipo} de ${p.nome}, referente a ${nomeDoPeriodo(periodo)}${aberto}${parte}.\n\n${tipo === 'semanal' ? 'O relatório mensal, com todas as semanas, é enviado no começo do mês seguinte.' : tipo === 'anual' ? 'Guarde este arquivo. Ele reúne os relatórios mensais do ano; as fotos estão nos relatórios de cada mês.' : `Guarde este arquivo. Os registros da rotina ficam na plataforma por ${MESES_GUARDA} meses e depois são apagados. Documentos, como alvarás e laudos, continuam guardados.`}` };
  });
}
async function enviar(p, cli, periodo) {
  const chave = chaveDe(p.id, periodo); if (await enviadoEm(cli.id, chave)) return true;
  for (const m of await montarEnvio(p, cli, periodo)) if (!await avisar(cli.id, `${chave}:${m.parte}`, cli.email, m.assunto, m.texto, m.anexos)) return false;
  await pool.query('INSERT IGNORE INTO emails (cliente_id, chave, enviado_em) VALUES (?,?,?)', [cli.id, chave, agora()]);
  return true;
}

const fimDoPeriodo = p => p.length === 10 ? maisDias(p, 6) : p.length === 7 ? maisDias(`${maisMes(p, 1)}-01`, -1) : `${p}-12-31`;
/* Falso quando o período já pode ter registros apagados: o relatório sairia incompleto. */
export const periodoInteiro = (p, periodo) => { const corte = maisMes(mesAtual(), -MESES_GUARDA - 1); return (periodo.length === 4 ? periodo + '-01' : periodo.slice(0, 7)) > corte || (p.liberado_em ?? '9').slice(0, 7) > corte; };
/* A administração manda de novo, quando quiser. Não conta como o envio automático, que é o que libera a limpeza. */
export async function reenviar(p, cli, periodo, { chave, usuarioId, para }) {
  for (const m of await montarEnvio(p, cli, periodo)) if (await mandar({ chave: `${chave}-${m.parte}`, usuarioId, clienteId: cli.id, tipo: 'relatorio', para, assunto: m.assunto, texto: m.texto, anexos: m.anexos }) !== 'enviado') return false;
  return true;
}

/* ---------- limpeza ---------- */
/* Tira a rotina dos meses já entregues. Ficam cadastro, plano, documentos, o que está em aberto e os serviços com ART ou validade. */
export function enxugar(d, saiu) {
  let n = 0; const velho = (k, x) => terminou(k, x) && saiu(String(feitoEm(k, x)).slice(0, 7)), tirar = (k, f) => { const antes = lista(d[k]); d[k] = antes.filter(x => !f(x)); n += antes.length - d[k].length; };
  tirar('rondas', x => velho('rondas', x));
  tirar('os', x => velho('os', x) && !x.rel?.art && !x.rel?.validade);
  const abertas = new Set(lista(d.os).filter(o => !terminou('os', o)).map(o => o.id));
  tirar('chamados', x => velho('chamados', x) && !abertas.has(x.os));
  const ch = new Set(lista(d.chamados).map(c => c.id));
  tirar('pend', x => velho('pend', x) && !ch.has(x.ch));
  tirar('ntf', x => saiu(String(x.dt ?? '').slice(0, 7)));
  for (const v of Object.values(d.vi ?? {})) if (v && (v.obs || lista(v.fotos).length) && saiu(String(feitoEm('vi', v)).slice(0, 7))) { v.obs = ''; v.fotos = []; n++; }
  return n;
}
/* Lembrete único por prédio, 10 dias antes da primeira vez em que registros antigos saem. Responde se a limpeza já pode acontecer. */
async function lembrar(p, cli) {
  const chave = `apaga:${p.id}`, hj = diaAtual(), enviado = await enviadoEm(cli.id, chave);
  if (enviado) return hj >= maisDias(new Date(enviado.replace(' ', 'T') + 'Z').toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' }), DIAS_LEMBRETE);
  const virada = `${maisMes(mesAtual(), 1)}-01`, daqui = maisDias(hj, DIAS_LEMBRETE), corte = maisMes(mesAtual(), -MESES_GUARDA - (daqui >= virada ? 0 : 1));
  if (!enxugar(lerJson(p.dados), m => /^\d{4}-\d\d$/.test(m) && m <= corte)) return false;
  await avisar(cli.id, chave, cli.email, `Lembrete: registros antigos de ${p.nome} começam a ser substituídos em ${br(daqui)}`,
    `Olá, ${cli.resp || cli.nome}.\n\nO ${p.nome} está completando ${MESES_GUARDA} meses de registros no Raio-X Predial. A partir de ${br(daqui)}, os registros mais antigos começam a ser apagados e substituídos pelos novos, um mês de cada vez. Os registros feitos até ${nomeDoPeriodo(corte)} são os primeiros.\n\nVocê já recebeu esses registros por e-mail, com as fotos, nos relatórios de cada mês. Confira se guardou esses arquivos. Se faltar algum, entre na plataforma antes dessa data, abra "Relatórios" e baixe de novo.\n\nSaem as rondas, os serviços concluídos, os chamados encerrados, os levantamentos e as fotos desses registros. Os documentos, como alvarás, laudos e AVCB, os serviços com ART ou validade e o que estiver em aberto continuam guardados.`);
  return false;
}
async function limpar(p, cli) {
  if (!await lembrar(p, cli)) return;
  const corte = maisMes(mesAtual(), -MESES_GUARDA - 1);
  const feitos = new Set((await linhas('SELECT chave FROM emails WHERE cliente_id = ? AND chave LIKE ?', [cli.id, chaveDe(p.id, '%')])).map(x => x.chave));
  const saiu = m => /^\d{4}-\d\d$/.test(m) && m <= corte && feitos.has(chaveDe(p.id, m)) && feitos.has(chaveDe(p.id, m.slice(0, 4)));
  const n = await transacao(async c => {
    const x = await uma('SELECT dados FROM predios WHERE id = ? FOR UPDATE', [p.id], c), d = lerJson(x.dados), k = enxugar(d, saiu);
    if (k) { await c.query('UPDATE predios SET dados = ?, versao = versao + 1 WHERE id = ?', [JSON.stringify(d), p.id]); await registrar({ nome: 'Sistema', cliente_id: cli.id }, `Registros com mais de ${MESES_GUARDA} meses apagados: ${k}`, p.id, c); }
    return k;
  });
  /* As fotos saem depois, com a mudança já gravada. Se falhar no meio, a próxima volta termina. */
  if (n || feitos.has(chaveDe(p.id, corte))) await apagarSoltos(p.id, `${maisMes(corte, 1)}-01 03:00:00`);
}

const tentou = new Map(); let rodando = false;
export async function rotinaDeRelatorios() {
  if (rodando || !ligado()) return; rodando = true;
  try {
    const atual = mesAtual(), passado = maisMes(atual, -1);
    for (const { id } of await linhas('SELECT p.id FROM predios p JOIN clientes c ON c.id = p.cliente_id WHERE p.liberado_em IS NOT NULL AND p.removido_em IS NULL AND c.removido_em IS NULL AND c.excluido_em IS NULL')) {
      if (Date.now() - (tentou.get(id) ?? -1e15) < 6 * 36e5) continue; // depois de uma falha, espera 6 horas
      try {
        const p = await uma('SELECT * FROM predios WHERE id = ?', [id]), cli = await uma('SELECT * FROM clientes WHERE id = ?', [p.cliente_id]), d = lerJson(p.dados);
        const comeco = p.liberado_em.slice(0, 7), meses = new Set();
        for (const k of ['rondas', 'os', 'chamados']) for (const x of lista(d[k])) { if (k === 'chamados' && String(x.data).slice(0, 7) >= comeco) meses.add(x.data.slice(0, 7)); if (terminou(k, x)) meses.add(String(feitoEm(k, x)).slice(0, 7)); }
        for (const v of Object.values(d.vi ?? {})) if (v) meses.add(String(feitoEm('vi', v)).slice(0, 7));
        /* O mês passado sai sempre, mesmo sem registros; os anteriores, só se tiverem algo por enviar. */
        if (comeco <= passado && !(cli.fim_em && cli.fim_em.slice(0, 7) < passado)) meses.add(passado);
        const M = [...meses].filter(m => /^\d{4}-\d\d$/.test(m) && m <= passado).sort(), anos = [...new Set(M.map(m => m.slice(0, 4)))].filter(a => a < atual.slice(0, 4));
        let bem = true;
        for (const periodo of [...M, ...anos]) if (!(bem = await enviar(p, cli, periodo))) break;
        /* A semana passada sai sempre; se o e-mail ficou parado, as semanas anteriores já estão no relatório do mês. */
        const semana = maisDias(segundaDe(diaAtual()), -7), mesesOk = bem;
        if (bem && p.liberado_em.slice(0, 10) <= maisDias(semana, 6) && !(cli.fim_em && cli.fim_em < semana)) bem = await enviar(p, cli, semana);
        if (!!p.relatorio_falha === bem) await pool.query('UPDATE predios SET relatorio_falha = ? WHERE id = ?', [bem ? null : hoje(), id]);
        if (!bem) tentou.set(id, Date.now());
        if (mesesOk) await limpar(p, cli);
      } catch (e) { tentou.set(id, Date.now()); console.error('relatórios', id, e.message); }
    }
  } finally { rodando = false; }
}
