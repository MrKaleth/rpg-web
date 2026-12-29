import type { CombatSnapshot } from '@rpg/engine';
import { devCharacters } from '../prisma/development-data.js';
import type { CombatStatus } from '../src/generated/prisma/client.js';
import type { RunRecord } from '../src/modules/adventures/adventure-run.repository.js';
import { CombatantFactory } from '../src/modules/combat/combatant.factory.js';
import { ContentService } from '../src/modules/content/content.service.js';

const content = new ContentService();
// Los intentos de 7A conservan sus condiciones históricas, también al reconstruir una victoria.
const adventure = content.adventure('goblin-hideout', '1.0.0');
const factory = new CombatantFactory();

// Datos sintéticos con los perfiles reales. Cada prueba recibe copias independientes.
export function encounterFixture(status: CombatStatus, encounterIndex: number) {
  const definition = content.encounter(adventure, encounterIndex);
  const actors = factory.build(devCharacters, definition);
  const outcome = status === 'VICTORY' || status === 'DEFEAT' ? status : null;
  const snapshot: CombatSnapshot = {
    schemaVersion: 1,
    phase: outcome ? 'FINISHED' : 'AWAITING_ACTION',
    outcome,
    turnIndex: 0,
    round: 1,
    initiativeOrder: actors.map((actor) => actor.id),
    combatants: Object.fromEntries(
      actors.map((actor, i) => {
        const defeated = actor.side === 'ENEMY' ? outcome === 'VICTORY' : outcome === 'DEFEAT';
        return [
          actor.id,
          {
            ...actor,
            currentHp: defeated ? 0 : actor.maxHp,
            actionEconomy: { actions: i === 0 && !outcome ? 1 : 0 },
            effects: [],
            proficiencyBonus: 2,
            initiative: 20 - i,
          },
        ];
      }),
    ),
  };
  return {
    id: `combat-${encounterIndex}`,
    encounterIndex,
    encounterId: definition.encounter.id,
    version: 3,
    status,
    snapshot,
  };
}

export function runFixture(status: RunRecord['status'], ...history: CombatStatus[]) {
  return {
    id: 'run',
    adventureId: adventure.adventureId,
    contentVersion: adventure.contentVersion,
    status,
    startedAt: new Date(1000),
    finishedAt: status === 'ACTIVE' ? null : new Date(2000),
    reward: null,
    partyId: 'group',
    party: { characters: devCharacters.map(({ id, classId }) => ({ id, classId })) },
    combats: history.map(encounterFixture),
  } satisfies RunRecord;
}
