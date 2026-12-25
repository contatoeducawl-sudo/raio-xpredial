/* Tabela de preços: este é o único lugar onde os preços existem. O site mostra o que está aqui.
   Ao mudar um preço, publique de novo: a lista vai para a central quando o servidor liga. */
export const FAIXAS = [
  { codigo: 'torre-100', nome: 'Raio-X Predial: torre com até 100 unidades', ate: 100, valor: 99.9, rotulo: 'Até 100 unidades' },
  { codigo: 'torre-200', nome: 'Raio-X Predial: torre de 101 a 200 unidades', ate: 200, valor: 149.9, rotulo: 'De 101 a 200 unidades' },
  { codigo: 'torre-201', nome: 'Raio-X Predial: torre com mais de 200 unidades', ate: Infinity, valor: 199.9, rotulo: 'Acima de 200 unidades' }
];
export const DIAS_TESTE = 7;
/* Desconto por quantidade de torres, o mesmo que o site anuncia. */
export const DESCONTOS = [[20, 0.2], [10, 0.15], [5, 0.1]];

export const listaDeProdutos = () => FAIXAS.map(f => ({ codigo: f.codigo, nome: f.nome, valor: f.valor, ciclo: 'MONTHLY', parcelas: 1, dias_acesso: 0, dias_teste: DIAS_TESTE }));
export const faixaDe = unidades => FAIXAS.find(f => unidades <= f.ate);

/* Recebe as torres do banco e devolve o carrinho em centavos exatos. */
export function montarCarrinho(torres) {
  const n = new Map();
  for (const t of torres) { const f = faixaDe(t.unidades); n.set(f, (n.get(f) ?? 0) + 1); }
  const itens = FAIXAS.filter(f => n.has(f)).map(f => ({ produto: f.codigo, quantidade: n.get(f) }));
  const soma = [...n].reduce((a, [f, q]) => a + Math.round(f.valor * 100) * q, 0);
  const taxa = (DESCONTOS.find(([min]) => torres.length >= min) ?? [0, 0])[1];
  const desconto = Math.round(soma * taxa);
  return { itens, subtotal: soma / 100, taxa, desconto: desconto / 100, valor: (soma - desconto) / 100 };
}
