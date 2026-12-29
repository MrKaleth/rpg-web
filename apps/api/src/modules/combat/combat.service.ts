import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createCombat, executeAction, type CombatContext, type DiceRoller } from '@rpg/engine';
import { rethrowDatabaseError } from '../../database/database-errors.js';
import { ContentService } from '../content/content.service.js';
import { CurrentUserService } from '../users/current-user.service.js';
import { CombatMapper } from './combat.mapper.js';
import { CombatRepository, type CombatRecord } from './combat.repository.js';
import { checkReferences, readSnapshot, resolveTurn, trainingStatus } from './combat-state.js';
import { CombatantFactory } from './combatant.factory.js';
import { ServerDiceRoller } from './dice-roller.js';
import type { CombatResponseDto } from './dto/combat-response.dto.js';
import type { ActionRequest } from './schemas/combat-request.js';

@Injectable()
export class CombatService {
  constructor(
    @Inject(CurrentUserService) private readonly currentUser: CurrentUserService,
    @Inject(CombatRepository) private readonly repository: CombatRepository,
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(CombatantFactory) private readonly factory: CombatantFactory,
    @Inject(ServerDiceRoller) private readonly dice: DiceRoller,
  ) {}

  create(): Promise<CombatResponseDto> {
    return this.withUser(async (userId) => {
      const party = await this.repository.getParty(userId);
      if (!party) throw new NotFoundException({ code: 'PARTY_NOT_FOUND' });
      if (!party.characters.length) throw new ConflictException({ code: 'PARTY_NOT_READY' });
      const active = party.adventureRuns[0];
      if (active) {
        throw new ConflictException({
          code: active.combats.length ? 'ACTIVE_COMBAT_EXISTS' : 'ACTIVE_ADVENTURE_EXISTS',
        });
      }
      const training = this.content.training();
      const participants = this.factory.build(party.characters, training);
      const context: CombatContext = { abilities: training.abilities, dice: this.dice };
      const turn = resolveTurn(() => createCombat(participants, context), context);
      const saved = await this.repository.create({
        userId,
        partyId: party.id,
        adventureId: training.adventureId,
        contentVersion: training.contentVersion,
        encounterId: training.encounter.id,
        snapshot: turn.snapshot,
        ...trainingStatus(turn.snapshot),
      });
      return CombatMapper.toResponse({ ...saved, ...turn, context, encounter: training.encounter });
    });
  }

  getActive(): Promise<CombatResponseDto | null> {
    return this.withUser(async (userId) => {
      const record = await this.repository.find(userId);
      return record ? CombatMapper.toResponse(this.restore(record)) : null;
    });
  }

  getById(combatId: string): Promise<CombatResponseDto> {
    return this.withUser(async (userId) => {
      const record = await this.ownedCombat(userId, combatId);
      return CombatMapper.toResponse(this.restore(record));
    });
  }

  act(combatId: string, request: ActionRequest): Promise<CombatResponseDto> {
    return this.withUser(async (userId) => {
      const record = await this.ownedCombat(userId, combatId);
      const { expectedVersion } = request;
      if (record.version !== expectedVersion)
        throw new ConflictException({ code: 'COMBAT_VERSION_CONFLICT' });
      const current = this.restore(record);
      const { snapshot, context } = current;
      if (snapshot.phase === 'FINISHED')
        throw new ConflictException({ code: 'COMBAT_ALREADY_FINISHED' });
      const actorId = snapshot.initiativeOrder[snapshot.turnIndex];
      const action = { ...request.action, actorId };
      const turn = resolveTurn(() => executeAction(snapshot, action, context), context, combatId);
      await this.repository.save({
        userId,
        combatId,
        adventureRunId: record.adventureRunId,
        expectedVersion,
        snapshot: turn.snapshot,
        ...trainingStatus(turn.snapshot),
      });
      return CombatMapper.toResponse({ ...current, ...turn, version: expectedVersion + 1 });
    });
  }

  private async withUser<T>(operation: (userId: string) => Promise<T>): Promise<T> {
    try {
      return await operation(await this.currentUser.getCurrentUserId());
    } catch (error) {
      rethrowDatabaseError(error);
    }
  }

  private async ownedCombat(userId: string, combatId: string) {
    const record = await this.repository.find(userId, combatId);
    if (!record) throw new NotFoundException({ code: 'COMBAT_NOT_FOUND' });
    return record;
  }

  private restore(record: CombatRecord) {
    const snapshot = readSnapshot(record);
    const { adventureId, contentVersion } = record.adventureRun;
    let content;
    try {
      content = this.content.resolve(adventureId, contentVersion, record.encounterId);
    } catch (error) {
      Logger.error(
        `Combat ${record.id} cannot resolve content version ${contentVersion}`,
        CombatService.name,
      );
      throw error;
    }
    checkReferences(record.id, snapshot, content);
    return {
      combatId: record.id,
      adventureRunId: record.adventureRunId,
      version: record.version,
      encounter: content.encounter,
      snapshot,
      events: [],
      context: { abilities: content.abilities, dice: this.dice },
    };
  }
}
