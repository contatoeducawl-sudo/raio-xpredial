# Raio-X Predial

Plataforma de manutenção predial: site, painel da administração e app do zelador.

- `index.html`: todas as telas. Aberto como arquivo (ou no GitHub Pages) funciona como demonstração, com dados fictícios no navegador. Entregue pelo servidor, usa login, banco e cobrança de verdade.
- `servidor/`: servidor em Node.js (18.17 ou mais novo) com MySQL ou MariaDB. A cobrança passa pela WL Central; o site nunca guarda CPF, CNPJ ou cartão.
- `testes/`: a central de teste e os testes da integração. Não precisam ir para o ar.

## Ligar o servidor

`npm install` e `npm start`. As tabelas são criadas sozinhas. A configuração vem de variáveis de ambiente, nunca do repositório:

| Variável | Para quê |
|---|---|
| `SITE_URL` | endereço público, `https://raio-xpredial.com.br` |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_SENHA` (ou `DB_PASSWORD`) | banco de dados (na Hostinger, `DB_HOST` é `127.0.0.1`) |
| `SEGREDO_SITE` | opcional. Sem ele, o servidor sorteia um e guarda em `PASTA_ARQUIVOS/.segredo`. Reconhece quem já usou o teste grátis: não troque nem apague |
| `ADMIN_EMAIL`, `ADMIN_SENHA` | primeiro acesso da administração geral, em `/#plataforma` |
| `ADMIN_REDEFINIR` | só para recuperar o acesso da administração: troque `ADMIN_SENHA`, ponha aqui um texto novo qualquer e reinicie. Vale uma vez por texto e desliga a verificação em duas etapas |
| `PROXIES` | quantos servidores da hospedagem ficam na frente do aplicativo e informam o endereço do visitante (padrão: 1) |
| `PASTA_ARQUIVOS` | pasta das fotos e PDFs, fora da pasta do site (padrão: `raiox-arquivos` na pasta pessoal da conta) |
| `COBRANCA` | `fechada` (padrão, mostra "Em breve") ou `central` (vendas abertas) |
| `CENTRAL_URL`, `CENTRAL_CHAVE`, `CENTRAL_SEGREDO` | ligação com a WL Central |

## Cortesias e descontos

Em "Cortesias e descontos", a administração geral dá de 1% a 100% a um cliente, prédio ou torre, com prazo. A cortesia vale sobre o que sobra depois do desconto da segunda torre em diante; entre várias, vale a maior. Com 100% em todas as torres o cliente fica isento e usa a plataforma sem assinatura na central (se havia uma, ela é cancelada). O servidor confere de hora em hora e devolve o valor normal quando o prazo acaba.

A WL Central manda os avisos para `POST /api/avisos-central`.

## Segurança

- Senhas com scrypt e sal próprio; sessão em cookie que o JavaScript não lê, com prazo por perfil; verificação em duas etapas por aplicativo (RFC 6238) com códigos de reserva.
- Limite de tentativas por endereço, por conta e geral. Entradas e recusas ficam registradas com o endereço por 6 meses.
- O servidor confere permissão em toda rota e o tipo de cada campo gravado. A página só executa os próprios scripts (CSP por impressão digital): não use `onclick=""` nem `<script>` montado em texto.
- Nunca ponha senha, chave ou dado de cliente neste repositório: ele é público.

## Testes

Com um MySQL ou MariaDB local: `DB_USER=... DB_SENHA=... npm test`. O banco `raiox_teste` é apagado e recriado a cada vez. `npm run test:seguranca` tenta invadir uma cópia local (banco `raiox_teste_seg`); nunca aponte para o endereço real.
