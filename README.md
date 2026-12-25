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
| `PASTA_ARQUIVOS` | pasta das fotos e PDFs, fora da pasta do site (padrão: `raiox-arquivos` na pasta pessoal da conta) |
| `COBRANCA` | `fechada` (padrão, mostra "Em breve") ou `central` (vendas abertas) |
| `CENTRAL_URL`, `CENTRAL_CHAVE`, `CENTRAL_SEGREDO` | ligação com a WL Central |

A WL Central manda os avisos para `POST /api/avisos-central`.

## Testes

Com um MySQL ou MariaDB local: `DB_USER=... DB_SENHA=... npm test`. O banco `raiox_teste` é apagado e recriado a cada vez.
