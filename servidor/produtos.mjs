/* Tabela de preços: este é o único lugar onde os preços existem. O site mostra o que está aqui.
   Ao mudar um preço, publique de novo: a lista vai para a central quando o servidor liga. */
export const FAIXAS = [
  { codigo: 'torre-100', nome: 'Raio-X Predial: torre com até 100 unidades', ate: 100, valor: 119.9, rotulo: 'Até 100 unidades' },
  { codigo: 'torre-200', nome: 'Raio-X Predial: torre de 101 a 200 unidades', ate: 200, valor: 199.9, rotulo: 'De 101 a 200 unidades' },
  { codigo: 'torre-201', nome: 'Raio-X Predial: torre com mais de 200 unidades', ate: Infinity, valor: 249.9, rotulo: 'Acima de 200 unidades' }
];
export const DIAS_TESTE = 7;
/* A torre de maior valor paga o preço cheio; da segunda em diante, este desconto. */
export const DESCONTO_DEMAIS = 0.2;

export const listaDeProdutos = () => FAIXAS.map(f => ({ codigo: f.codigo, nome: f.nome, valor: f.valor, ciclo: 'MONTHLY', parcelas: 1, dias_acesso: 0, dias_teste: DIAS_TESTE }));
export const faixaDe = unidades => FAIXAS.find(f => unidades <= f.ate);

/* A cortesia de uma torre é a maior entre as que valem para ela: do cliente, do prédio ou da própria torre. Elas não se somam. */
const cortesiaDa = (t, cortesias) => Math.max(0, ...cortesias.filter(c => (!c.predio_id || c.predio_id === t.predio_id) && (!c.torre_id || c.torre_id === t.id)).map(c => c.percentual));

/* Recebe as torres e as cortesias do banco e devolve o carrinho em centavos exatos.
   Primeiro entra o desconto da segunda torre em diante; a cortesia vale sobre o que sobra de cada torre. */
export function montarCarrinho(torres, cortesias = []) {
  const n = new Map();
  for (const t of torres) { const f = faixaDe(t.unidades); n.set(f, (n.get(f) ?? 0) + 1); }
  const itens = FAIXAS.filter(f => n.has(f)).map(f => ({ produto: f.codigo, quantidade: n.get(f) }));
  const cheio = torres.map(t => Math.round(faixaDe(t.unidades).valor * 100)), maior = cheio.indexOf(Math.max(0, ...cheio));
  const porTorre = torres.map((t, i) => {
    const liquido = i === maior ? cheio[i] : Math.round(cheio[i] * (1 - DESCONTO_DEMAIS)), cortesia = cortesiaDa(t, cortesias);
    return { liquido, cortesia, tira: Math.round(liquido * cortesia / 100) };
  });
  const somar = l => l.reduce((a, v) => a + v, 0);
  const soma = somar(cheio), demais = soma - somar(porTorre.map(t => t.liquido)), cortesia = somar(porTorre.map(t => t.tira));
  return { itens, subtotal: soma / 100, taxa: demais ? DESCONTO_DEMAIS : 0, desconto_demais: demais / 100, cortesia: cortesia / 100, desconto: (demais + cortesia) / 100, valor: (soma - demais - cortesia) / 100,
    torres: porTorre.map(t => ({ liquido: t.liquido / 100, cortesia: t.cortesia })) };
}
