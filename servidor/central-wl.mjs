/* Ligação com a WL Central. Fica só no SERVIDOR do site (nunca no navegador). Node 18+, Firebase Functions, Supabase e Deno.
   Em projeto CommonJS: const { CentralWL } = await import('./central-wl.mjs'); */
export class CentralWL {
  constructor(url, chave, segredo) { this.url = String(url).replace(/\/+$/, ''); this.chave = chave; this.segredo = segredo; }
  vender(pedido) { return this.#chamar('POST', '/api/v1/vendas', pedido); }
  consultar(codigo) { return this.#chamar('GET', `/api/v1/vendas/${encodeURIComponent(codigo)}`); }
  cancelar(codigo) { return this.#chamar('POST', `/api/v1/vendas/${encodeURIComponent(codigo)}/cancelar`); }
  estornar(codigo) { return this.#chamar('POST', `/api/v1/vendas/${encodeURIComponent(codigo)}/estornar`); }
  alterar(codigo, itens) { return this.#chamar('POST', `/api/v1/vendas/${encodeURIComponent(codigo)}/alterar`, itens); }
  /* Filtros: situacao, email, referencia, de, ate (AAAA-MM-DD), pagina. Vêm 50 por página. */
  listar(filtros = {}) { return this.#chamar('GET', `/api/v1/vendas?${new URLSearchParams(filtros)}`); }
  resumo(mes = '') { return this.#chamar('GET', `/api/v1/resumo?mes=${encodeURIComponent(mes)}`); }
  ping() { return this.#chamar('GET', '/api/v1/ping'); }
  /* Lista completa: o que não vier nela deixa de ser vendido pela central. */
  enviarProdutos(produtos) { return this.#chamar('PUT', '/api/v1/produtos', { completo: true, produtos }); }
  enviarHistorico(vendas) { return this.#chamar('POST', '/api/v1/historico', { vendas }); }
  /* Confere que o aviso veio mesmo da central. "corpo" é o texto cru recebido, antes de qualquer JSON.parse.
     Devolve os dados ou null. Aceita os cabeçalhos do Express/Firebase (req.headers) e do fetch (request.headers). */
  async lerAviso(corpo, cabecalhos) {
    const ler = n => String((typeof cabecalhos.get === 'function' ? cabecalhos.get(n) : cabecalhos[n]) ?? '');
    const hora = ler('x-central-hora'), veio = ler('x-central-assinatura');
    if (!this.segredo || !/^\d+$/.test(hora) || Math.abs(Date.now() / 1000 - Number(hora)) > 300 || !/^[0-9a-f]{64}$/.test(veio)) return null;
    const enc = new TextEncoder();
    const k = await crypto.subtle.importKey('raw', enc.encode(this.segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const bytes = Uint8Array.from(veio.match(/../g), x => parseInt(x, 16));
    return await crypto.subtle.verify('HMAC', k, bytes, enc.encode(`${hora}.${corpo}`)) ? JSON.parse(corpo) : null;
  }
  async #chamar(method, caminho, dados) {
    let r, j;
    try {
      r = await fetch(this.url + caminho, { method, headers: { Authorization: `Bearer ${this.chave}`, 'Content-Type': 'application/json' },
        body: dados === undefined ? undefined : JSON.stringify(dados), signal: AbortSignal.timeout(40000) });
      j = await r.json();
    } catch { throw new ErroCentral('A central não respondeu. Tente de novo.', 0); }
    if (!r.ok) throw new ErroCentral(j?.erro ?? 'A central não respondeu. Tente de novo.', r.status);
    return j;
  }
}
/* status 0 ou 5xx: pode tentar de novo com a mesma referência. 4xx: a central recusou; mostre a mensagem. */
export class ErroCentral extends Error { constructor(m, status) { super(m); this.status = status; } }
