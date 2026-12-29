import { InternalServerErrorException, Logger } from '@nestjs/common';
import {
  effectiveArmorClass,
  getAvailableActions,
  type ActiveEffect,
  type CombatAction,
  type Combatant,
  type CombatContext,
  type CombatEvent,
  type CombatSnapshot,
} from '@rpg/engine';
import type {
  AvailableActionDto,
  AdventureContext,
  CombatantDto,
  CombatResponseDto,
  EffectDto,
} from './dto/combat-response.dto.js';

interface CombatView {
  adventure: AdventureContext;
  status: CombatResponseDto['status'];
  combatId: string;
  adventureRunId: string;
  version: number;
  snapshot: CombatSnapshot;
  context: CombatContext;
  encounter: { id: string; name: string };
  events: CombatEvent[];
}

function effectDto(effect: ActiveEffect): EffectDto {
  const { id, abilityId, sourceId, stat, value, remainingTurns } = effect;
  return { id, abilityId, sourceId, stat, value, remainingTurns };
}

function combatantDto(actor: Combatant): CombatantDto {
  const { id, source, side, name, level, initiative, currentHp, maxHp, resources, effects } = actor;
  return {
    id,
    source:
      source.type === 'CHARACTER'
        ? { type: source.type, classId: source.classId }
        : { type: source.type, enemyId: source.enemyId },
    side,
    name,
    level,
    initiative,
    currentHp,
    maxHp,
    effectiveArmorClass: effectiveArmorClass(actor),
    resources,
    effects: effects.map(effectDto),
  };
}

function actionDto(action: CombatAction, context: CombatContext): AvailableActionDto {
  if (action.type === 'END_TURN') return { type: action.type };
  const { type, abilityId, targetIds } = action;
  const { name, description, category, targeting, actionCost, resourceCost } =
    context.abilities[abilityId];
  return {
    type,
    abilityId,
    targetIds,
    ability: { name, description, category, targeting, actionCost, resourceCost },
  };
}

export class CombatMapper {
  static toResponse(input: CombatView): CombatResponseDto {
    const { combatId, adventureRunId, version, snapshot, context, encounter, events } = input;
    const { phase, round, turnIndex, initiativeOrder, combatants, outcome } = snapshot;
    const active = input.status === 'ACTIVE';
    const actions = active ? getAvailableActions(snapshot, context) : [];
    // El motor siempre ofrece END_TURN al jugador en un turno válido.
    if (active && actions.length === 0) {
      Logger.error(
        `Combat ${combatId} version ${version} has no legal decisions`,
        CombatMapper.name,
      );
      throw new InternalServerErrorException({ code: 'INVALID_COMBAT_SNAPSHOT' });
    }
    return {
      combatId,
      adventureRunId,
      version,
      status: input.status,
      ...input.adventure,
      encounter: { id: encounter.id, name: encounter.name },
      state: {
        round,
        phase,
        turnIndex,
        activeCombatantId: active ? initiativeOrder[turnIndex] : null,
        initiativeOrder,
        combatants: Object.fromEntries(
          initiativeOrder.map((id) => [id, combatantDto(combatants[id])]),
        ),
        outcome,
      },
      availableActions: actions.map((action) => actionDto(action, context)),
      events: events.map((event) =>
        event.type === 'EFFECT_APPLIED' ? { ...event, effect: effectDto(event.effect) } : event,
      ),
    };
  }
}
