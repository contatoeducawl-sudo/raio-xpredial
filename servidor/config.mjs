/* Configuração do servidor. Tudo vem das variáveis de ambiente; nada secreto fica no código. */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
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
    database: env.DB_NAME || '', user: env.DB_USER || '', password: env.DB_SENHA || env.DB_PASSWORD || ''
  },
  arquivos: path.resolve(env.PASTA_ARQUIVOS || path.join(os.homedir(), 'raiox-arquivos')),
  admin: { email: String(env.ADMIN_EMAIL || '').trim().toLowerCase(), senha: env.ADMIN_SENHA || '', redefinir: String(env.ADMIN_REDEFINIR || '').slice(0, 100) },
  /* E-mails automáticos: endereço que envia e o servidor dele. Sem isto, nenhum e-mail sai. */
  correio: { host: env.EMAIL_HOST || '', porta: Number(env.EMAIL_PORTA || 465), usuario: env.EMAIL_USUARIO || '', senha: env.EMAIL_SENHA || '', de: String(env.EMAIL_REMETENTE || env.EMAIL_USUARIO || '').trim(), teste: String(env.EMAIL_TESTE || '').trim().toLowerCase() },
  /* Código por e-mail em toda entrada. Só "desligada" desliga. */
  entradaEmail: env.ENTRADA_EMAIL !== 'desligada',
  /* Quantos servidores ficam entre o visitante e este aplicativo e acrescentam o endereço em X-Forwarded-For. */
  proxies: Math.max(0, Math.trunc(Number(env.PROXIES ?? 1)) || 0)
};

export const cookieSeguro = config.site.startsWith('https://');

/* Sem SEGREDO_SITE, o servidor sorteia um na primeira vez e guarda na pasta de arquivos, fora do site e do banco. */
function segredoGuardado() {
  const f = path.join(config.arquivos, '.segredo');
  mkdirSync(config.arquivos, { recursive: true, mode: 0o700 });
  try { writeFileSync(f, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  return readFileSync(f, 'utf8').trim();
}
export function conferirConfig() {
  config.segredoSite ||= segredoGuardado();
  const falta = [];
  if (!config.banco.database || !config.banco.user) falta.push('DB_NAME e DB_USER');
  if (config.segredoSite.length < 32) falta.push('SEGREDO_SITE (32 caracteres ou mais)');
  if (config.cobranca === 'central' && !(config.central.url && config.central.chave && config.central.segredo)) falta.push('CENTRAL_URL, CENTRAL_CHAVE e CENTRAL_SEGREDO');
  if (falta.length) throw new Error('Configuração incompleta: ' + falta.join('; '));
}
