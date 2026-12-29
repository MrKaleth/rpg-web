import {
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { transitionParty, type DiceRoller } from '@rpg/engine';
import { CombatService } from '../combat/combat.service.js';
import { CombatantFactory } from '../combat/combatant.factory.js';
import { ServerDiceRoller } from '../combat/dice-roller.js';
import { openEncounter, openedEncounter } from '../combat/encounter.js';
import { ContentService } from '../content/content.service.js';
import { CurrentUserService, withUser } from '../users/current-user.service.js';
import { AdventureRunRepository } from './adventure-run.repository.js';
import { inspectRun } from './adventure-state.js';
import { AdventureMapper } from './adventure.mapper.js';
import type {
  AdventureDto,
  AdventureRunResponseDto,
  EncounterResponseDto,
} from './dto/adventure-response.dto.js';
import type { RunDecision } from './schemas/adventure-request.js';

function conflict(): never {
  throw new ConflictException({ code: 'ADVENTURE_STATE_CONFLICT' });
}

@Injectable()
export class AdventuresService {
  constructor(
    @Inject(CurrentUserService) private readonly currentUser: CurrentUserService,
    @Inject(AdventureRunRepository) private readonly repository: AdventureRunRepository,
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(CombatService) private readonly combats: CombatService,
    @Inject(CombatantFactory) private readonly factory: CombatantFactory,
    @Inject(ServerDiceRoller) private readonly dice: DiceRoller,
  ) {}

  catalog(): Promise<AdventureDto[]> {
    return withUser(this.currentUser, async () =>
      this.content
        .catalog()
        .map(({ adventureId, name, description, type, encounters, rewards }) => ({
          adventureId,
          name,
          description,
          type,
          rewardPreview: rewards,
          totalEncounters: encounters.length,
        })),
    );
  }
  start(adventureId: string): Promise<EncounterResponseDto> {
    return this.combats.start(adventureId);
  }

  getActive(): Promise<AdventureRunResponseDto | null> {
    return withUser(this.currentUser, async (userId) => {
      const record = await this.repository.findRun(userId);
      return record ? AdventureMapper.toResponse(inspectRun(record, this.content)) : null;
    });
  }
  getById(runId: string): Promise<AdventureRunResponseDto> {
    return withUser(this.currentUser, async (userId) =>
      AdventureMapper.toResponse(await this.owned(userId, runId)),
    );
  }

  continue(adventureRunId: string, expected: RunDecision): Promise<EncounterResponseDto> {
    return withUser(this.currentUser, async (userId) => {
      const { adventure, last, runPhase, record } = await this.owned(
        userId,
        adventureRunId,
        expected,
      );
      if (runPhase !== 'BETWEEN_ENCOUNTERS') conflict();
      const encounterIndex = last.encounterIndex + 1;
      const transition = transitionParty(last.snapshot);
      if (!transition.ok)
        throw new InternalServerErrorException({ code: 'INVALID_COMBAT_SNAPSHOT' });
      const enemies = this.factory.enemies(this.content.encounter(adventure, encounterIndex));
      const { write, events } = openEncounter(
        adventure,
        encounterIndex,
        [...transition.players, ...enemies],
        this.dice,
        last.id,
      );
      const saved = await this.repository.continue({
        userId,
        adventureRunId,
        partyId: record.partyId,
        encounterIndex,
        ...expected,
        ...write,
      });
      return openedEncounter(saved, this.content, this.dice, events);
    });
  }

  abandon(adventureRunId: string, expected: RunDecision): Promise<AdventureRunResponseDto> {
    return withUser(this.currentUser, async (userId) => {
      const { last } = await this.owned(userId, adventureRunId, expected);
      if (last.status !== 'ACTIVE' && last.status !== 'VICTORY') conflict();
      const saved = await this.repository.abandon({
        userId,
        adventureRunId,
        encounterIndex: last.encounterIndex,
        status: last.status,
        ...expected,
      });
      return AdventureMapper.toResponse(inspectRun(saved, this.content));
    });
  }

  private async owned(userId: string, id: string, expected?: RunDecision) {
    const record = await this.repository.findRun(userId, id);
    if (!record) throw new NotFoundException({ code: 'ADVENTURE_RUN_NOT_FOUND' });
    const run = inspectRun(record, this.content);
    if (
      expected &&
      (record.status !== 'ACTIVE' ||
        run.last.id !== expected.expectedLastCombatId ||
        run.last.version !== expected.expectedCombatVersion)
    )
      conflict();
    return run;
  }
}
