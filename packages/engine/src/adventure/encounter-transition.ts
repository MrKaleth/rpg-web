import {
  combatSnapshotSchema,
  type CharacterId,
  type CombatantInput,
  type CombatSnapshot,
} from '../schemas/combat-state.js';

export type PartyTransition =
  { ok: true; players: CombatantInput[] } | { ok: false; error: { code: 'INVALID_COMBAT_STATE' } };

// El servidor comprueba que la aventura siga activa y tenga otro encuentro.
export function transitionParty(snapshot: CombatSnapshot): PartyTransition {
  const invalid = { ok: false, error: { code: 'INVALID_COMBAT_STATE' } } as const;
  const parsed = combatSnapshotSchema.safeParse(snapshot);
  if (!parsed.success || parsed.data.phase !== 'FINISHED' || parsed.data.outcome !== 'VICTORY') {
    return invalid;
  }

  const players: CombatantInput[] = [];
  const characters = new Set<CharacterId>();
  const { combatants } = parsed.data;
  // El orden de las nuevas tiradas debe ser independiente de la iniciativa anterior y del JSONB.
  for (const id of Object.keys(combatants).sort()) {
    const actor = combatants[id];
    if (actor.source.type !== 'CHARACTER') continue;
    if (characters.has(actor.source.characterId)) return invalid;
    characters.add(actor.source.characterId);

    // Zod ya creó copias independientes. Solo pasan los campos de entrada y la CA base.
    players.push({
      id,
      source: actor.source,
      side: actor.side,
      name: actor.name,
      level: actor.level,
      attributes: actor.attributes,
      currentHp: actor.currentHp === 0 ? 1 : actor.currentHp,
      maxHp: actor.maxHp,
      armorClass: actor.armorClass,
      savingThrowProficiencies: actor.savingThrowProficiencies,
      abilities: actor.abilities,
      resources: actor.resources,
    });
  }
  return { ok: true, players };
}
