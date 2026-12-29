import {
  advanceCombat,
  calculateLevelUp,
  combatSnapshotSchema,
  createCombat,
  executeAction,
  getAvailableActions,
  getLevelProgress,
  transitionParty,
  type CombatAction,
  type CombatContext,
  type CombatResult,
  type CombatSnapshot,
  type CombatantInput,
  type DiceRoller,
} from '@rpg/engine';
import { devCharacters } from '../prisma/development-data.js';
import { CombatantFactory } from '../src/modules/combat/combatant.factory.js';
import { ContentService } from '../src/modules/content/content.service.js';

const catalog = new ContentService();
const adventure = catalog.adventure('goblin-hideout');
if (adventure.contentVersion !== '1.1.0') throw new Error('Expected goblin-hideout 1.1.0');
const factory = new CombatantFactory();
const patrol = catalog.encounter(adventure, 0);
const chief = catalog.encounter(adventure, 1);
const seeds = Array.from({ length: 300 }, (_, i) => (0x71a1 + i * 0x9e3779b9) >>> 0);

function xorshift32(seed: number): DiceRoller {
  let value = seed;
  return {
    roll(sides) {
      value ^= value << 13;
      value ^= value >>> 17;
      value ^= value << 5;
      return Math.floor(((value >>> 0) * sides) / 2 ** 32) + 1;
    },
  };
}

function party(level: 1 | 2) {
  if (level === 1) return devCharacters;
  const experience = getLevelProgress(0).nextLevelExperience;
  if (experience === null) throw new Error('Missing second level');
  return devCharacters.map((hero) => {
    const upgraded = calculateLevelUp({ ...hero, experience });
    return { ...hero, level: upgraded.level, maxHp: upgraded.maxHp, experience };
  });
}

type Use = Extract<CombatAction, { type: 'USE_ABILITY' }>;

function choose(snapshot: CombatSnapshot, context: CombatContext) {
  const menu = getAvailableActions(snapshot, context).filter((item) => item.type === 'USE_ABILITY');
  const target = (item: Use) => snapshot.combatants[item.targetIds[0]];
  // La ordenación estable conserva los desempates del menú del motor.
  const lowestHp = (a: Use, b: Use) => target(a).currentHp - target(b).currentHp;
  const heal = menu
    .filter((item) => item.abilityId === 'heal' && target(item).currentHp * 2 <= target(item).maxHp)
    .sort(lowestHp)[0];
  if (heal) return heal;

  const blast = menu.find((item) => item.abilityId === 'arcane-blast');
  if (blast && menu.filter((item) => item.abilityId === 'fire-bolt').length > 1) return blast;
  const attack = menu
    .filter((item) => item.abilityId === 'sword-strike' || item.abilityId === 'fire-bolt')
    .sort(lowestHp)[0];
  if (!attack) throw new Error('No eligible action in the engine menu');
  return attack;
}

function unwrap(result: CombatResult) {
  if (!result.ok) throw new Error(result.error.code);
  return result.state;
}

function play(participants: CombatantInput[], context: CombatContext) {
  let state = unwrap(createCombat(participants, context));
  for (let decisions = 0; ; decisions++) {
    const snapshot = combatSnapshotSchema.parse(unwrap(advanceCombat(state, context)));
    if (snapshot.phase === 'FINISHED') return { decisions, snapshot };
    if (decisions === 100) throw new Error('More than 100 decisions in one encounter');
    state = unwrap(executeAction(snapshot, choose(snapshot, context), context));
  }
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

function simulate(initial: CombatantInput[], fullAdventure: boolean, seed: number) {
  // Cada intento tiene su propia secuencia. La patrulla y el jefe comparten la misma.
  const context = { abilities: adventure.abilities, dice: xorshift32(seed) };
  const first = play(initial, context);
  let last = first;
  if (fullAdventure && first.snapshot.outcome === 'VICTORY') {
    const next = transitionParty(first.snapshot);
    if (!next.ok) throw new Error(next.error.code);
    last = play([...next.players, ...factory.enemies(chief)], context);
  }
  const heroes = Object.values(last.snapshot.combatants).filter((hero) => hero.side === 'PLAYER');
  const slots = heroes.map((hero) => hero.resources['spell_slot_1']).filter(Boolean);
  const patrolRounds = fullAdventure ? first.snapshot.round : 0;
  const reachedChief = !fullAdventure || first.snapshot.outcome === 'VICTORY';
  const chiefRounds = reachedChief ? last.snapshot.round : 0;
  return {
    won: last.snapshot.outcome === 'VICTORY',
    patrolRounds,
    chiefRounds,
    rounds: patrolRounds + chiefRounds,
    decisions: last.decisions + (fullAdventure && reachedChief ? first.decisions : 0),
    hp: sum(heroes.map((hero) => hero.currentHp)),
    fallen: heroes.filter((hero) => hero.currentHp === 0).length,
    spent: sum(slots.map((slot) => slot.max - slot.current)),
    remaining: sum(slots.map((slot) => slot.current)),
  };
}

type Attempt = ReturnType<typeof simulate>;

function stats(values: number[]) {
  if (!values.length) return null;
  const ordered = values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  const median = values.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
  const total = sum(values);
  return { total, mean: total / values.length, median };
}

function summarize(attempts: Attempt[], maxHp: number) {
  const finalHp = stats(attempts.map((run) => run.hp));
  return {
    attempts: attempts.length,
    rounds: stats(attempts.map((run) => run.rounds)),
    decisions: stats(attempts.map((run) => run.decisions)),
    finalHp,
    finalHpPercent: finalHp && {
      mean: (100 * finalHp.total) / (maxHp * attempts.length),
      median: (100 * finalHp.median) / maxHp,
    },
    fallenAtEnd: stats(attempts.map((run) => run.fallen)),
    withFallenAtEnd: attempts.filter((run) => run.fallen > 0).length,
    slotsSpent: stats(attempts.map((run) => run.spent)),
    slotsRemaining: stats(attempts.map((run) => run.remaining)),
  };
}

function series(level: 1 | 2, fullAdventure: boolean) {
  const initial = factory.build(party(level), fullAdventure ? patrol : chief);
  const players = initial.filter((actor) => actor.side === 'PLAYER');
  const maxHp = sum(players.map((hero) => hero.maxHp));
  const valid: Attempt[] = [];
  const errors = [];
  for (const [index, seed] of seeds.entries()) {
    try {
      valid.push(simulate(initial, fullAdventure, seed));
    } catch (error) {
      errors.push({ index, seed, error: String(error) });
    }
  }
  const wins = valid.filter((run) => run.won);
  const reachedChief = valid.filter((run) => run.chiefRounds > 0);
  return {
    scenario: fullAdventure ? 'adventure' : 'chief',
    level,
    maxHp,
    slots: sum(players.map((hero) => hero.resources['spell_slot_1']?.max ?? 0)),
    attempted: seeds.length,
    valid: valid.length,
    errors,
    wins: wins.length,
    defeats: valid.length - wins.length,
    winPercent: valid.length ? (100 * wins.length) / valid.length : null,
    patrolDefeats: valid.length - reachedChief.length,
    reachedChief: reachedChief.length,
    chiefDefeats: reachedChief.length - wins.length,
    patrolRounds: fullAdventure ? stats(valid.map((run) => run.patrolRounds)) : null,
    chiefRounds: stats(reachedChief.map((run) => run.chiefRounds)),
    overall: summarize(valid, maxHp),
    victories: summarize(wins, maxHp),
  };
}

const results = [series(1, true), series(2, true), series(1, false), series(2, false)];
const { adventureId, contentVersion } = adventure;
console.log(JSON.stringify({ adventureId, contentVersion, results }, null, 2));
if (results.some((result) => result.errors.length)) process.exitCode = 1;
