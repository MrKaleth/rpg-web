import { ProgressionError } from '@rpg/engine';
import { assertLocalDevelopment, loadRootEnv } from '../src/database/database-config.js';
import { createPrismaClient } from '../src/database/prisma-client.js';
import { checkProgression, reconcileParty } from '../src/modules/progression/reconciliation.js';

function report(data: object) {
  console.log(JSON.stringify(data));
}

async function run() {
  const operation = process.argv[2];
  // La autorización debe venir del proceso que ejecuta el comando, nunca del .env raíz.
  const confirmed = process.env['PROGRESSION_CONFIRM_DATABASE'];
  loadRootEnv();
  assertLocalDevelopment();
  const client = createPrismaClient();
  try {
    const { database, characters, owners } = await checkProgression(client);
    const pending = characters.filter((row) => row.status === 'PENDING');
    const inconsistent = characters.filter((row) => row.status === 'INCONSISTENT');
    report({
      operation,
      scope: 'classic',
      database,
      total: characters.length,
      ok: characters.length - pending.length - inconsistent.length,
      pending: pending.length,
      inconsistent: inconsistent.length,
    });
    if (operation === 'check') {
      for (const row of characters) report(row);
      return inconsistent.length ? 2 : 0;
    }
    if (operation !== 'reconcile' || !confirmed || database !== confirmed) {
      report({ error: 'DATABASE_CONFIRMATION_REQUIRED', database });
      return 1;
    }

    // El diagnóstico selecciona grupos. La decisión de escritura se vuelve a tomar con bloqueos.
    const committed: string[] = [];
    let updated = 0;
    let skipped = 0;
    const parties = new Map<string, typeof characters>();
    for (const row of characters) {
      const group = parties.get(row.partyId);
      if (group) group.push(row);
      else parties.set(row.partyId, [row]);
    }
    for (const [partyId, rows] of parties) {
      if (rows.every((row) => row.status === 'OK')) {
        skipped += rows.length;
        report({ partyId, skippedIds: rows.map((row) => row.id) });
        continue;
      }
      const userId = owners.get(partyId);
      if (!userId) throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
      const owner = { partyId, userId };
      try {
        const result = await reconcileParty(client, owner, confirmed);
        committed.push(partyId);
        updated += result.updated;
        skipped += result.skipped;
        report({ partyId, ...result });
      } catch (error) {
        const code = error instanceof ProgressionError ? error.code : 'RECONCILIATION_FAILED';
        report({ error: code, partyId, committed, updated, skipped });
        const other = await checkProgression(client, owner);
        for (const row of other.characters) if (row.status === 'INCONSISTENT') report(row);
        return error instanceof ProgressionError ? 2 : 1;
      }
    }
    report({ database, committed, updated, skipped });
    return 0;
  } finally {
    await client.$disconnect();
  }
}

try {
  process.exitCode = await run();
} catch {
  report({ error: 'PROGRESSION_COMMAND_FAILED' });
  process.exitCode = 1;
}
