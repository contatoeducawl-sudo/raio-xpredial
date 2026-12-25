/* Tabela de preços: este é o único lugar onde os preços existem. O site mostra o que está aqui.
   Ao mudar um preço, publique de novo: a lista vai para a central quando o servidor liga. */
export const FAIXAS = [
  { codigo: 'torre-100', nome: 'Raio-X Predial: torre com até 100 unidades', ate: 100, valor: 99.9, rotulo: 'Até 100 unidades' },
  { codigo: 'torre-200', nome: 'Raio-X Predial: torre de 101 a 200 unidades', ate: 200, valor: 149.9, rotulo: 'De 101 a 200 unidades' },
  { codigo: 'torre-201', nome: 'Raio-X Predial: torre com mais de 200 unidades', ate: Infinity, valor: 199.9, rotulo: 'Acima de 200 unidades' }
];
export const DIAS_TESTE = 7;
/* A torre de maior valor paga o preço cheio; da segunda em diante, este desconto. */
export const DESCONTO_DEMAIS = 0.2;

export const listaDeProdutos = () => FAIXAS.map(f => ({ codigo: f.codigo, nome: f.nome, valor: f.valor, ciclo: 'MONTHLY', parcelas: 1, dias_acesso: 0, dias_teste: DIAS_TESTE }));
export const faixaDe = unidades => FAIXAS.find(f => unidades <= f.ate);

/* Recebe as torres do banco e devolve o carrinho em centavos exatos. */
export function montarCarrinho(torres) {
  const n = new Map();
  for (const t of torres) { const f = faixaDe(t.unidades); n.set(f, (n.get(f) ?? 0) + 1); }
  const itens = FAIXAS.filter(f => n.has(f)).map(f => ({ produto: f.codigo, quantidade: n.get(f) }));
  const centavos = torres.map(t => Math.round(faixaDe(t.unidades).valor * 100));
  const soma = centavos.reduce((a, v) => a + v, 0);
  const desconto = Math.round((soma - Math.max(0, ...centavos)) * DESCONTO_DEMAIS);
  return { itens, subtotal: soma / 100, taxa: desconto ? DESCONTO_DEMAIS : 0, desconto: desconto / 100, valor: (soma - desconto) / 100 };
}
