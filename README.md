# Raio-X Predial

Plataforma de manutenção predial: site, painel da administração e app do zelador.

- `index.html`: todas as telas. Aberto como arquivo (ou no GitHub Pages) funciona como demonstração, com dados fictícios no navegador. Entregue pelo servidor, usa login, banco e cobrança de verdade.
- `servidor/`: servidor em Node.js (20 ou mais novo) com MySQL ou MariaDB. A cobrança passa pela WL Central; o site nunca guarda CPF, CNPJ ou cartão.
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
| `EMAIL_HOST`, `EMAIL_PORTA`, `EMAIL_USUARIO`, `EMAIL_SENHA`, `EMAIL_REMETENTE` | envio dos e-mails automáticos (porta padrão: 465). Sem eles, nenhum e-mail sai e nenhum dado é excluído |
| `ENTRADA_EMAIL` | quem entra com e-mail digita um código recebido por e-mail. `desligada` é a saída de emergência, se o envio parar e ninguém conseguir entrar; apague a variável depois |
| `EMAIL_TESTE` | opcional: ao ligar, o site manda uma mensagem de teste para este endereço, uma vez só por endereço |
| `CENTRAL_URL`, `CENTRAL_CHAVE`, `CENTRAL_SEGREDO` | ligação com a WL Central |

## Cortesias e descontos

Em "Cortesias e descontos", a administração geral dá de 1% a 100% a um cliente, prédio ou torre, com prazo. A cortesia vale sobre o que sobra depois do desconto da segunda torre em diante; entre várias, vale a maior. Com 100% em todas as torres o cliente fica isento e usa a plataforma sem assinatura na central (se havia uma, ela é cancelada). O servidor confere de hora em hora e devolve o valor normal quando o prazo acaba.

Quem vai usar com cortesia se cadastra em `#assinar-cadastro`, sem contrato nem cobrança (`POST /api/cadastro`), e aparece em "Esperando liberação". Um botão dá 2 meses de isenção e avisa o cliente por e-mail. No fim do prazo o acesso fecha até ele assinar.

## Relatórios e limpeza dos 12 meses

Com o e-mail ligado, cada prédio liberado recebe toda segunda um PDF com o que foi registrado na semana anterior e, no começo do mês, um com tudo o que foi registrado no mês anterior, os dois com fotos (`servidor/relatorios.mjs`). Se o e-mail ficar parado, só a última semana é enviada depois; as outras já estão no relatório do mês. Quando as fotos pesam mais de 11 MB, ele sai em partes, uma por e-mail. Em janeiro sai também o relatório do ano, sem fotos. O mês de cada registro é o dia em que o servidor o recebeu pronto (`fch`); quem muda um registro pronto faz ele entrar no próximo relatório.

Passados 12 meses, saem do banco as rondas, os serviços concluídos, os chamados encerrados, as observações e fotos dos levantamentos e as fotos que ninguém mais usa. Só sai o mês cujos relatórios, mensal e anual, foram aceitos pelo e-mail. Antes da primeira limpeza de cada prédio, o cliente recebe um lembrete, e nada é apagado antes de completar 10 dias desse envio. Documentos, reformas, cadastro, plano, itens em aberto e serviços com ART ou validade ficam. Se o envio falhar, a administração vê um aviso no painel, o servidor tenta de novo e nada é apagado.

## Atraso e fim de contrato

Com o e-mail ligado, o cliente recebe avisos 6 e 3 dias antes do vencimento, no dia e, em atraso, a cada 3 dias até pagar ou cancelar. Os textos dizem que o acesso cai com 10 dias, a mesma tolerância da WL Central, e que a assinatura é cancelada com 30.

O contrato termina quando a assinatura é encerrada e o acesso acaba. A partir daí, o cliente tem 60 dias para baixar os dados. Ele e a administração são avisados no começo e 15 dias antes do fim; nesses 15 dias o cliente é lembrado a cada 3. A tela "Fim de contrato" mostra os prazos e baixa o backup. Depois dos 60 dias, prédios, pessoas, fotos e documentos são apagados sozinhos; ficam o nome do cliente, o contrato aceito e os pedidos. Nada é apagado se o último aviso não tiver saído por e-mail pelo menos 10 dias antes, ou se a central não responder na hora de conferir. Quem assina de novo dentro do prazo não perde nada.

O contrato de adesão fica na constante `CONTRATO` do `index.html`: a tela, o PDF timbrado, a cópia por e-mail e o código de verificação saem dela. Ao mudar o texto, mude também a versão em `montarAceite`. O PDF baixado na hora da assinatura sai com CNPJ e CPF completos; depois, só com os últimos números, porque o site não os guarda. O dia de vencimento escolhido vai para a WL Central em `dia_vencimento`.

A WL Central manda os avisos para `POST /api/avisos-central`.

## Segurança

- Senhas com scrypt e sal próprio; sessão em cookie que o JavaScript não lê, com prazo por perfil; verificação em duas etapas por aplicativo (RFC 6238) com códigos de reserva.
- Limite de tentativas por endereço, por conta e geral. Entradas e recusas ficam registradas com o endereço por 6 meses.
- O servidor confere permissão em toda rota e o tipo de cada campo gravado. A página só executa os próprios scripts (CSP por impressão digital): não use `onclick=""` nem `<script>` montado em texto.
- Nunca ponha senha, chave ou dado de cliente neste repositório: ele é público.

## Cópias de segurança

Todo dia o servidor grava o banco inteiro em `PASTA_ARQUIVOS/copias` (`servidor/copias.mjs`), lê a cópia de volta para conferir e guarda por 30 dias. Em "Cópias de segurança", a administração geral baixa a cópia (sem senhas), baixa as fotos de cada mês e devolve um prédio ao estado de um dia anterior. As cópias ficam no mesmo servidor do site: é preciso baixar uma por mês e guardar fora.

Banco perdido: crie um banco vazio, configure as variáveis e rode `npm run devolver-copia -- caminho/da/copia.jsonl.gz`. Se a cópia for uma das baixadas pela tela, as senhas não vêm: use `ADMIN_REDEFINIR` para entrar e crie senhas novas para as pessoas.

A página é enxugada ao ligar (sem comentários, nomes internos trocados) e, aberta em outro domínio, leva ao site verdadeiro. Se o endereço do site mudar, mude `SITE_URL`.

## Testes

Com um MySQL ou MariaDB local: `DB_USER=... DB_SENHA=... npm test`. `npm run test:copias` confere as cópias de segurança (bancos `raiox_teste_cop` e `raiox_teste_cop2`). `npm run test:emails` confere a tela "E-mails" e os avisos de cobrança (banco `raiox_teste_email`); os quatro testes podem rodar ao mesmo tempo. O banco `raiox_teste` é apagado e recriado a cada vez. `npm run test:seguranca` tenta invadir uma cópia local (banco `raiox_teste_seg`); nunca aponte para o endereço real.

## Cartilha de configuração

Só quem tem acesso em dia (o teste grátis conta) lê a cartilha, no menu do painel. O texto, as telas e o PDF **não ficam neste repositório, que é público**: moram na pasta de arquivos do servidor, fora das versões do site, e continuam lá depois de cada publicação. Para trocar o conteúdo, gere o arquivo novo, grave a impressão digital dele em `servidor/cartilha.sha256`, publique e envie com `curl --data-binary @cartilha.gz https://SITE/api/cartilha-arquivo`. Só o arquivo com aquela impressão é aceito, uma vez.
