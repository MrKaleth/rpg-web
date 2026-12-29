import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { executeAction, type DiceRoller } from '@rpg/engine';
import { ContentService } from '../content/content.service.js';
import { CurrentUserService, withUser } from '../users/current-user.service.js';
import { inspectRun, encounterStatus } from '../adventures/adventure-state.js';
import type { EncounterResponseDto } from '../adventures/dto/adventure-response.dto.js';
import { CombatMapper } from './combat.mapper.js';
import { CombatRepository } from './combat.repository.js';
import { resolveTurn } from './combat-state.js';
import { combatView, openEncounter, openedEncounter } from './encounter.js';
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

  async create(): Promise<CombatResponseDto> {
    return (await this.start(this.content.training().adventureId, true)).combat;
  }

  start(adventureId: string, legacy = false): Promise<EncounterResponseDto> {
    return withUser(this.currentUser, async (userId) => {
      const party = await this.repository.getParty(userId);
      if (!party) throw new NotFoundException({ code: 'PARTY_NOT_FOUND' });
      const adventure = this.content.adventure(adventureId);
      const active = party.adventureRuns[0];
      if (active) {
        const { runPhase } = inspectRun(active, this.content);
        throw new ConflictException({
          code:
            legacy && runPhase === 'IN_COMBAT' ? 'ACTIVE_COMBAT_EXISTS' : 'ACTIVE_ADVENTURE_EXISTS',
        });
      }
      const participants = this.factory.build(
        party.characters,
        this.content.encounter(adventure, 0),
      );
      const { write, events } = openEncounter(adventure, 0, participants, this.dice);
      const saved = await this.repository.create({
        userId,
        partyId: party.id,
        expectedRunCount: party._count.adventureRuns,
        adventureId,
        contentVersion: adventure.contentVersion,
        legacy,
        ...write,
      });
      return openedEncounter(saved, this.content, this.dice, events);
    });
  }

  getActive(): Promise<CombatResponseDto | null> {
    return withUser(this.currentUser, async (userId) => {
      const record = await this.repository.find(userId);
      if (!record) return null;
      const run = inspectRun(record, this.content);
      if (run.runPhase !== 'IN_COMBAT') return null;
      return CombatMapper.toResponse({ ...combatView(run, run.last, this.dice), events: [] });
    });
  }

  getById(combatId: string): Promise<CombatResponseDto> {
    return withUser(this.currentUser, async (userId) =>
      CombatMapper.toResponse({ ...(await this.ownedCombat(userId, combatId)), events: [] }),
    );
  }

  act(combatId: string, request: ActionRequest): Promise<CombatResponseDto> {
    return withUser(this.currentUser, async (userId) => {
      const { expectedVersion } = request;
      const current = await this.ownedCombat(userId, combatId, expectedVersion);
      if (current.status !== 'ACTIVE')
        throw new ConflictException({ code: 'COMBAT_ALREADY_FINISHED' });
      const { snapshot, context, adventure } = current;
      const actorId = snapshot.initiativeOrder[snapshot.turnIndex];
      const action = { ...request.action, actorId };
      const turn = resolveTurn(() => executeAction(snapshot, action, context), context, combatId);
      const { status, runStatus, runPhase } = encounterStatus(
        turn.snapshot,
        adventure.encounterIndex,
        adventure.totalEncounters,
      );
      await this.repository.save({
        userId,
        combatId,
        adventureRunId: current.adventureRunId,
        expectedVersion,
        encounterIndex: adventure.encounterIndex,
        snapshot: turn.snapshot,
        status,
        runStatus,
      });
      return CombatMapper.toResponse({
        ...current,
        ...turn,
        status,
        adventure: { ...adventure, runPhase },
        version: expectedVersion + 1,
      });
    });
  }

  private async ownedCombat(userId: string, combatId: string, expectedVersion?: number) {
    const record = await this.repository.find(userId, combatId);
    const combat = record?.combats.find((item) => item.id === combatId);
    if (!record || !combat) throw new NotFoundException({ code: 'COMBAT_NOT_FOUND' });
    if (expectedVersion !== undefined && combat.version !== expectedVersion)
      throw new ConflictException({ code: 'COMBAT_VERSION_CONFLICT' });
    const run = inspectRun(record, this.content);
    return combatView(run, run.combats[combat.encounterIndex], this.dice);
  }
}
