/* Recupera o banco inteiro a partir de uma cópia de segurança. Uso: npm run devolver-copia -- caminho/da/copia.jsonl.gz */
import { conferirConfig } from './config.mjs';
import { criarTabelas, pool } from './banco.mjs';
import { devolverTudo } from './copias.mjs';

try {
  if (!process.argv[2]) throw new Error('Informe o arquivo da cópia.');
  conferirConfig(); await criarTabelas();
  const { em, n } = await devolverTudo(process.argv[2]);
  console.log(`Cópia de ${em} (UTC) devolvida:`, n);
} catch (e) { console.error('Não foi possível devolver a cópia:', e.message); process.exitCode = 1; } finally { await pool.end(); }
