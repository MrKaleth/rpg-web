import { loadRootEnv } from '../src/database/database-config.js';
import { createPrismaClient } from '../src/database/prisma-client.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { devCharacters, devUser } from './development-data.js';

class CheckError extends Error {}

async function checkDatabase(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SET TRANSACTION READ ONLY`;
  const [server] = await tx.$queryRaw<{ database: string; username: string; version: string }[]>`
    SELECT current_database() AS database, current_user AS username,
           current_setting('server_version') AS version
  `;
  if (
    server.database !== process.env['POSTGRES_DB'] ||
    server.username !== process.env['POSTGRES_USER']
  ) {
    throw new CheckError('La base o el usuario conectado difieren de la configuración.');
  }
  console.log(
    `Conexión correcta a PostgreSQL ${server.version} · ${server.database} · ${server.username}`,
  );
  const counts = {
    users: await tx.user.count(),
    parties: await tx.party.count(),
    characters: await tx.character.count(),
    adventure_runs: await tx.adventureRun.count(),
    combats: await tx.combat.count(),
    adventure_rewards: await tx.adventureReward.count(),
    campaign_runs: await tx.campaignRun.count(),
  };
  console.table(counts);

  const users = await tx.user.findMany({
    where: { OR: [{ id: devUser.id }, { username: devUser.username }] },
  });
  const party = await tx.party.findFirst({
    where: { userId: devUser.id, campaignRunId: null },
  });
  const characters = await tx.character.findMany({
    where: {
      id: { in: devCharacters.map(({ id }) => id) },
      party: { userId: devUser.id, campaignRunId: null },
    },
    orderBy: { partySlot: 'asc' },
  });
  if (users.length === 0 && !party && characters.length === 0) {
    console.log('Seed de desarrollo ausente.');
    return;
  }
  if (
    users.length !== 1 ||
    users[0].id !== devUser.id ||
    users[0].username !== devUser.username ||
    party?.userId !== devUser.id
  ) {
    throw new CheckError('El usuario o la propiedad del grupo de desarrollo son incorrectos.');
  }
  if (
    characters.length !== devCharacters.length ||
    characters.some((c) => c.partyId !== party.id || c.protagonistOrdinal !== null)
  ) {
    throw new CheckError('Faltan personajes iniciales o pertenecen a otro grupo.');
  }
  console.log(
    `${devUser.username} · ${party.name} · ${characters.length} personajes iniciales vinculados`,
  );
  console.table(
    characters.map(({ name, classId, isProtagonist, partySlot }) => ({
      name,
      classId,
      isProtagonist,
      partySlot,
    })),
  );
}

loadRootEnv();
const prisma = createPrismaClient();
try {
  await prisma.$transaction(checkDatabase, { isolationLevel: 'RepeatableRead' });
} catch (error) {
  console.error(
    error instanceof CheckError
      ? error.message
      : 'Comprueba la conexión y las siete tablas de dominio con db:migrate:status.',
  );
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
