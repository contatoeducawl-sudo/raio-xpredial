/* Banco MySQL/MariaDB: conexão, criação das tabelas e transações. */
import mysql from 'mysql2/promise';
import { config } from './config.mjs';

export const pool = mysql.createPool({
  ...config.banco, waitForConnections: true, connectionLimit: 10, charset: 'utf8mb4',
  dateStrings: true, timezone: 'Z', maxIdle: 4, idleTimeout: 60000, enableKeepAlive: true
});
pool.on('connection', c => c.query("SET time_zone = '+00:00', SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION'"));

const TABELAS = [
  `CREATE TABLE IF NOT EXISTS clientes (
    id VARCHAR(32) PRIMARY KEY, tipo VARCHAR(30) NOT NULL, nome VARCHAR(200) NOT NULL, resp VARCHAR(200) NOT NULL DEFAULT '',
    email VARCHAR(200) NOT NULL DEFAULT '', tel VARCHAR(40) NOT NULL DEFAULT '', doc_final CHAR(2) NOT NULL DEFAULT '',
    divulgar TINYINT NOT NULL DEFAULT 0, nome_site VARCHAR(200) NOT NULL DEFAULT '', logo VARCHAR(32) NULL,
    aceite LONGTEXT NULL, criado_em DATETIME NOT NULL, removido_em DATETIME NULL)`,
  `CREATE TABLE IF NOT EXISTS predios (
    id VARCHAR(32) PRIMARY KEY, cliente_id VARCHAR(32) NOT NULL, codigo VARCHAR(12) NOT NULL UNIQUE, nome VARCHAR(200) NOT NULL,
    dados LONGTEXT NOT NULL, versao INT NOT NULL DEFAULT 1, token_publico VARCHAR(40) NULL UNIQUE,
    liberado_em DATETIME NULL, criado_em DATETIME NOT NULL, removido_em DATETIME NULL,
    INDEX (cliente_id), FOREIGN KEY (cliente_id) REFERENCES clientes(id))`,
  `CREATE TABLE IF NOT EXISTS torres (
    id VARCHAR(32) NOT NULL, predio_id VARCHAR(32) NOT NULL, ordem INT NOT NULL, nome VARCHAR(80) NOT NULL, unidades INT NOT NULL, pavimentos INT NOT NULL DEFAULT 0,
    PRIMARY KEY (predio_id, id), FOREIGN KEY (predio_id) REFERENCES predios(id))`,
  `CREATE TABLE IF NOT EXISTS usuarios (
    id VARCHAR(32) PRIMARY KEY, perfil VARCHAR(12) NOT NULL, funcao VARCHAR(20) NOT NULL DEFAULT '', cliente_id VARCHAR(32) NULL, predio_id VARCHAR(32) NULL,
    nome VARCHAR(200) NOT NULL, email VARCHAR(200) NULL UNIQUE, senha VARCHAR(255) NOT NULL, criado_em DATETIME NOT NULL, removido_em DATETIME NULL,
    INDEX (predio_id), INDEX (cliente_id), FOREIGN KEY (cliente_id) REFERENCES clientes(id), FOREIGN KEY (predio_id) REFERENCES predios(id))`,
  `CREATE TABLE IF NOT EXISTS sessoes (
    token CHAR(64) PRIMARY KEY, usuario_id VARCHAR(32) NOT NULL, criada_em DATETIME NOT NULL, expira_em DATETIME NOT NULL,
    INDEX (usuario_id), INDEX (expira_em), FOREIGN KEY (usuario_id) REFERENCES usuarios(id))`,
  /* Um pedido por assinatura. O acesso do cliente vem só daqui, e estes campos só mudam pelo que a central responde. */
  `CREATE TABLE IF NOT EXISTS pedidos (
    referencia VARCHAR(40) PRIMARY KEY, cliente_id VARCHAR(32) NOT NULL, usuario_id VARCHAR(32) NOT NULL, chave VARCHAR(64) NOT NULL UNIQUE,
    codigo VARCHAR(20) NULL UNIQUE, itens TEXT NOT NULL, desconto DECIMAL(10,2) NOT NULL DEFAULT 0, valor DECIMAL(10,2) NOT NULL, forma VARCHAR(15) NOT NULL,
    doc_resumo CHAR(64) NOT NULL, sem_teste TINYINT NOT NULL DEFAULT 0,
    situacao VARCHAR(20) NOT NULL DEFAULT 'aguardando', acesso TINYINT NOT NULL DEFAULT 0, acesso_ate DATE NULL, teste_ate DATE NULL,
    vencimento DATE NULL, pago_em DATE NULL, primeiro_pago_em DATE NULL, link VARCHAR(500) NULL, nota_fiscal VARCHAR(500) NULL, estorno_link VARCHAR(500) NULL,
    criado_em DATETIME NOT NULL, conferido_em DATETIME NULL,
    INDEX (cliente_id), INDEX (situacao), INDEX (doc_resumo), FOREIGN KEY (cliente_id) REFERENCES clientes(id))`,
  /* Descontos e isenções dados pela administração. Sem prédio: vale para o cliente inteiro. Sem torre: para todas as torres do prédio. Sem fim: até ser encerrada. */
  `CREATE TABLE IF NOT EXISTS cortesias (
    id VARCHAR(32) PRIMARY KEY, cliente_id VARCHAR(32) NOT NULL, predio_id VARCHAR(32) NULL, torre_id VARCHAR(32) NULL, percentual INT NOT NULL,
    inicio DATE NOT NULL, fim DATE NULL, motivo VARCHAR(200) NOT NULL DEFAULT '', usuario_id VARCHAR(32) NOT NULL, criado_em DATETIME NOT NULL, encerrada_em DATETIME NULL,
    INDEX (cliente_id), FOREIGN KEY (cliente_id) REFERENCES clientes(id))`,
  `CREATE TABLE IF NOT EXISTS arquivos (
    id VARCHAR(32) PRIMARY KEY, cliente_id VARCHAR(32) NOT NULL, predio_id VARCHAR(32) NULL, tipo VARCHAR(40) NOT NULL, tamanho INT NOT NULL,
    usuario_id VARCHAR(32) NOT NULL, criado_em DATETIME NOT NULL, INDEX (predio_id), INDEX (cliente_id))`,
  `CREATE TABLE IF NOT EXISTS registros (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, em DATETIME NOT NULL, usuario_id VARCHAR(32) NULL, usuario VARCHAR(250) NOT NULL, cliente_id VARCHAR(32) NULL, predio_id VARCHAR(32) NULL,
    acao VARCHAR(300) NOT NULL, INDEX (em), INDEX (predio_id))`,
  /* E-mails automáticos já enviados: a chave impede o mesmo aviso de sair duas vezes. */
  `CREATE TABLE IF NOT EXISTS emails (cliente_id VARCHAR(32) NOT NULL, chave VARCHAR(80) NOT NULL, enviado_em DATETIME NOT NULL, PRIMARY KEY (cliente_id, chave))`,
  /* Tudo o que saiu (ou falhou) por e-mail, para a tela "E-mails" da administração. Fica 12 meses. */
  `CREATE TABLE IF NOT EXISTS mensagens (
    id VARCHAR(64) PRIMARY KEY, em DATETIME NOT NULL, cliente_id VARCHAR(32) NULL, usuario_id VARCHAR(32) NULL, tipo VARCHAR(20) NOT NULL, para VARCHAR(200) NOT NULL,
    assunto VARCHAR(300) NOT NULL, texto MEDIUMTEXT NOT NULL, anexos INT NOT NULL DEFAULT 0, st VARCHAR(10) NOT NULL, INDEX (em), INDEX (cliente_id))`,
  /* Código de entrada por e-mail: só o resumo, um por pessoa. */
  `CREATE TABLE IF NOT EXISTS codigos_entrada (
    usuario_id VARCHAR(32) PRIMARY KEY, resumo VARCHAR(64) NOT NULL, expira_em DATETIME NOT NULL, tentativas INT NOT NULL DEFAULT 0, enviado_em DATETIME NOT NULL, janela_em DATETIME NOT NULL, envios INT NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS ajustes (nome VARCHAR(40) PRIMARY KEY, valor VARCHAR(200) NOT NULL)`
];

/* Colunas que entraram depois da primeira versão. */
const COLUNAS = [
  ['usuarios', 'duas_etapas', 'VARCHAR(200) NULL'], ['usuarios', 'duas_etapas_nova', 'VARCHAR(200) NULL'],
  ['usuarios', 'duas_etapas_passo', 'BIGINT NOT NULL DEFAULT 0'], ['usuarios', 'duas_etapas_reserva', 'TEXT NULL'],
  ['sessoes', 'vista_em', 'DATETIME NULL'], ['registros', 'ip', 'VARCHAR(45) NULL'],
  ['pedidos', 'atraso_desde', 'DATE NULL'], ['predios', 'relatorio_falha', 'DATE NULL'],
  ['clientes', 'fim_em', 'DATE NULL'], ['clientes', 'copia_em', 'DATE NULL'], ['clientes', 'excluido_em', 'DATETIME NULL']
];
export async function criarTabelas() {
  for (const t of TABELAS) await pool.query(t + ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
  for (const [tabela, coluna, tipo] of COLUNAS) {
    if (await uma('SELECT 1 AS s FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?', [tabela, coluna])) continue;
    try { await pool.query(`ALTER TABLE ${tabela} ADD COLUMN ${coluna} ${tipo}`); } catch (e) { if (e.code !== 'ER_DUP_FIELDNAME') throw e; }
  }
}
export const linhas = async (sql, p = [], c = pool) => (await c.query(sql, p))[0];
export const uma = async (sql, p = [], c = pool) => (await c.query(sql, p))[0][0] ?? null;

export async function transacao(fn) {
  const c = await pool.getConnection();
  try {
    await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await c.beginTransaction();
    const r = await fn(c);
    await c.commit();
    return r;
  } catch (e) { await c.rollback().catch(() => {}); throw e; } finally { c.release(); }
}
export const agora = (ms = 0) => new Date(Date.now() + ms).toISOString().slice(0, 19).replace('T', ' ');
export const hoje = (dias = 0) => new Date(Date.now() + dias * 864e5).toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' });

/* O endereço (ip) entra só nos registros de acesso: entrada, saída e tentativa recusada. */
export async function registrar(u, acao, predioId = null, c = pool, ip = null) {
  await c.query('INSERT INTO registros (em, usuario_id, usuario, cliente_id, predio_id, acao, ip) VALUES (?,?,?,?,?,?,?)',
    [agora(), u?.id ?? null, String(u?.nome ?? 'Sistema').slice(0, 250), u?.cliente_id ?? null, predioId ?? u?.predio_id ?? null, String(acao).slice(0, 300), ip && String(ip).slice(0, 45)]);
}
