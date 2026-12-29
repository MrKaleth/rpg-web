import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { getDatabaseUrl } from './database-config.js';

export function createPrismaClient(): PrismaClient {
  // PrismaPg normaliza la etiqueta de zona al leer timestamptz. PostgreSQL
  // debe entregar la hora en UTC para que el ISO del recibo conserve el instante.
  const adapter = new PrismaPg({ connectionString: getDatabaseUrl(), options: '-c timezone=UTC' });
  return new PrismaClient({ adapter });
}
