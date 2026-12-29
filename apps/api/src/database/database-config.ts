import { existsSync } from 'node:fs';
import { isIPv6 } from 'node:net';

export function loadRootEnv(): void {
  const file = new URL('../../../../.env', import.meta.url);
  if (existsSync(file)) process.loadEnvFile(file);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable ${name} en el entorno o el .env raíz.`);
  return value;
}

export function getDatabaseUrl(): string {
  const host = required('POSTGRES_HOST');
  const port = required('POSTGRES_PORT');
  if (!isIPv6(host) && !/^[a-zA-Z0-9._-]+$/.test(host)) {
    throw new Error('POSTGRES_HOST debe ser un nombre de servidor o una dirección IP.');
  }
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('POSTGRES_PORT debe ser un puerto entre 1 y 65535.');
  }
  const server = isIPv6(host) ? `[${host}]` : host;
  const user = encodeURIComponent(required('POSTGRES_USER'));
  const password = encodeURIComponent(required('POSTGRES_PASSWORD'));
  const database = encodeURIComponent(required('POSTGRES_DB'));
  return `postgresql://${user}:${password}@${server}:${port}/${database}`;
}

export function assertLocalDevelopment(): void {
  const host = required('POSTGRES_HOST');
  if (
    process.env['NODE_ENV'] !== 'development' ||
    !['127.0.0.1', 'localhost', '::1'].includes(host)
  ) {
    throw new Error('Esta operación requiere NODE_ENV=development y PostgreSQL local.');
  }
}
