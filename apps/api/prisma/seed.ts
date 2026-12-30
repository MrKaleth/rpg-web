import { assertLocalDevelopment, loadRootEnv } from '../src/database/database-config.js';
import { createPrismaClient } from '../src/database/prisma-client.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { devCharacters, devParty, devUser } from './development-data.js';

class SeedConflict extends Error {}

async function seed(tx: Prisma.TransactionClient) {
  // Serializa también el primer arranque, cuando todavía no existe la fila del usuario.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${devUser.id}, 0))`;
  const user = await tx.user.findUnique({ where: { id: devUser.id } });
  if (!user) {
    await tx.user.create({ data: devUser });
  } else if (user.username !== devUser.username) {
    throw new SeedConflict('El UUID de dev_player pertenece a otro usuario.');
  }

  const party = await tx.party.findFirst({
    where: { userId: devUser.id, campaignRunId: null },
    select: { id: true },
  });
  if (!party) {
    await tx.party.create({ data: devParty });
  }
  const partyId = party?.id ?? devParty.id;

  let charactersCreated = 0;
  for (const data of devCharacters) {
    const character = await tx.character.findUnique({
      where: { id: data.id, partyId, party: { userId: devUser.id, campaignRunId: null } },
      select: { protagonistOrdinal: true, companionId: true, isProtagonist: true },
    });
    if (!character) {
      await tx.character.create({ data: { ...data, partyId } });
      charactersCreated++;
    } else if (
      character.protagonistOrdinal !== null ||
      character.companionId !== data.companionId ||
      character.isProtagonist !== data.isProtagonist
    ) {
      throw new SeedConflict(`El UUID de ${data.name} corresponde a otro grupo o personaje.`);
    }
  }

  return { userCreated: !user, partyCreated: !party, charactersCreated };
}

loadRootEnv();
assertLocalDevelopment();
const prisma = createPrismaClient();
try {
  const { userCreated, partyCreated, charactersCreated } = await prisma.$transaction(seed);
  const charactersKept = devCharacters.length - charactersCreated;
  console.log(`Usuario ${devUser.username} ${userCreated ? 'creado' : 'conservado'}.`);
  console.log(`Grupo de desarrollo ${partyCreated ? 'creado' : 'conservado'}.`);
  console.log(`Personajes creados ${charactersCreated}, conservados ${charactersKept}.`);
} catch (error) {
  if (error instanceof SeedConflict) {
    console.error(error.message);
  } else if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    console.error(
      'Conflicto de unicidad (P2002) en el usuario, el grupo, personajes o posiciones.',
    );
  } else {
    console.error('No se pudo completar el seed. Comprueba la conexión y las migraciones.');
  }
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
