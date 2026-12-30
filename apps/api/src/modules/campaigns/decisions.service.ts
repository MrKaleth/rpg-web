import { ConflictException, Inject, Injectable } from '@nestjs/common';
import type { CampaignDecision } from '../../generated/prisma/client.js';
import { ContentService } from '../content/content.service.js';
import { CurrentUserService, withUser } from '../users/current-user.service.js';
import { inconsistentCampaign } from './campaign-errors.js';
import { advance, checkHistory, checkPosition, receiptChoice } from './campaign-narrative.js';
import { parseDecision, type DecisionCommand } from './campaign-request.js';
import type { DecisionDto } from './campaign-response.dto.js';
import { inspect } from './campaign.mapper.js';
import { history, loadRun } from './campaign.repository.js';
import { DecisionRepository, saveDecision, type LockedRun } from './decision.repository.js';

function conflict(code: string): never {
  throw new ConflictException({ code });
}

function decisionDto(row: CampaignDecision): DecisionDto {
  const { id: decisionId, campaignRunId, choiceId, versionBefore, versionAfter, createdAt } = row;
  return {
    decisionId,
    campaignRunId,
    choiceId,
    versionBefore,
    versionAfter,
    committedAt: createdAt.toISOString(),
  };
}

@Injectable()
export class DecisionsService {
  constructor(
    @Inject(CurrentUserService) private readonly current: CurrentUserService,
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(DecisionRepository) private readonly repository: DecisionRepository,
  ) {}

  private replay(command: DecisionCommand, run: LockedRun, row: CampaignDecision) {
    if (row.userId !== command.userId || row.requestKey !== command.requestKey)
      inconsistentCampaign();
    if (row.campaignRunId !== command.campaignRunId) conflict('IDEMPOTENCY_KEY_REUSED');
    const { narrative } = this.content.savedCampaign(run.campaignId, row.contentVersion);
    if (
      !narrative ||
      row.contentVersion !== run.contentVersion ||
      row.versionAfter > run.version ||
      row.createdAt < run.createdAt ||
      row.createdAt > run.updatedAt ||
      (run.endedAt !== null && row.createdAt > run.endedAt)
    )
      inconsistentCampaign();
    receiptChoice(narrative, row);
    if (
      row.versionBefore !== command.expectedVersion ||
      row.choiceId !== command.choiceId ||
      row.requestFingerprint !== command.requestFingerprint
    )
      conflict('IDEMPOTENCY_KEY_REUSED');
    return row;
  }

  private eligible(run: LockedRun, expectedVersion: number) {
    const edition = this.content.savedCampaign(run.campaignId, run.contentVersion);
    const graph = edition.narrative;
    if (!graph) conflict('NARRATIVE_NOT_AVAILABLE');
    if (run.version !== expectedVersion) conflict('CAMPAIGN_VERSION_CONFLICT');
    if (run.status !== 'ACTIVE') conflict('CAMPAIGN_NOT_ACTIVE');
    const node = graph.definition.nodes.find((n) => n.nodeId === run.currentNodeId);
    if (!node) inconsistentCampaign();
    if (node.kind === 'CHECKPOINT') conflict('NARRATIVE_NOT_AVAILABLE');
    return { edition, graph };
  }

  decide(id: string, body: unknown, rawHeaders: readonly string[], query: unknown) {
    return withUser(this.current, async (userId) => {
      const command = { userId, ...parseDecision(id, body, rawHeaders, query) };
      const row = await this.repository.execute(
        command,
        (run, previous) => this.replay(command, run, previous),
        async (tx, current) => {
          const { edition, graph } = this.eligible(current, command.expectedVersion);
          const run = await loadRun(tx, userId, command.campaignRunId);
          if (!run) inconsistentCampaign();
          const { heroClass } = inspect(run, edition);
          if (heroClass === null) inconsistentCampaign();
          const position = checkPosition(graph, run, heroClass);
          const rows = await history(tx, userId, run.id);
          checkHistory(run, graph, position, heroClass, rows);
          const next = advance(graph, position, heroClass, command.choiceId);
          return saveDecision(tx, command, run, next);
        },
      );
      return decisionDto(row);
    });
  }
}
