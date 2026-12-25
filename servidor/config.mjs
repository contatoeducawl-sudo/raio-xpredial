/* Configuração do servidor. Tudo vem das variáveis de ambiente; nada secreto fica no código. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env;
export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  porta: Number(env.PORT || 3000),
  site: String(env.SITE_URL || 'https://raio-xpredial.com.br').replace(/\/+$/, ''),
  /* Chave geral da venda. Só "central" abre; qualquer outro valor (ou nenhum) deixa fechada. */
  cobranca: env.COBRANCA === 'central' ? 'central' : 'fechada',
  central: { url: env.CENTRAL_URL || '', chave: env.CENTRAL_CHAVE || '', segredo: env.CENTRAL_SEGREDO || '' },
  /* Embaralha o CPF/CNPJ (para reconhecer quem já usou o teste grátis) sem guardar o número. */
  segredoSite: env.SEGREDO_SITE || '',
  banco: {
    host: env.DB_HOST || '127.0.0.1', port: Number(env.DB_PORT || 3306),
    database: env.DB_NAME || '', user: env.DB_USER || '', password: env.DB_SENHA || ''
  },
  arquivos: path.resolve(env.PASTA_ARQUIVOS || path.join(RAIZ, '..', 'raiox-arquivos')),
  admin: { email: String(env.ADMIN_EMAIL || '').trim().toLowerCase(), senha: env.ADMIN_SENHA || '' }
};

export const cookieSeguro = config.site.startsWith('https://');

export function conferirConfig() {
  const falta = [];
  if (!config.banco.database || !config.banco.user) falta.push('DB_NAME e DB_USER');
  if (config.segredoSite.length < 32) falta.push('SEGREDO_SITE (32 caracteres ou mais)');
  if (config.cobranca === 'central' && !(config.central.url && config.central.chave && config.central.segredo)) falta.push('CENTRAL_URL, CENTRAL_CHAVE e CENTRAL_SEGREDO');
  if (falta.length) throw new Error('Configuração incompleta: ' + falta.join('; '));
}
