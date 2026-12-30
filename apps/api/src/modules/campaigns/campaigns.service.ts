import { createHash } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createNarrativeState } from '@rpg/engine';
import { checkPosition } from './campaign-narrative.js';
import { ContentService } from '../content/content.service.js';
import { CurrentUserService, withUser } from '../users/current-user.service.js';
import { CampaignRepository, type CampaignRecord } from './campaign.repository.js';
import { campaignDetail, campaignDto, campaignSummary } from './campaign.mapper.js';
import { inconsistentCampaign, isCreationConflict } from './campaign-errors.js';
import { parseCreation, type CreateCampaignRequest } from './campaign-request.js';
import { createProtagonist } from './protagonist.factory.js';

function fingerprint({ campaignId, contentVersion, protagonist }: CreateCampaignRequest) {
  const values = [
    'create-campaign-v1',
    campaignId,
    contentVersion,
    protagonist.name,
    protagonist.classId,
  ];
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

function replay(winner: { id: string; creationFingerprint: string } | null, expected: string) {
  if (!winner) inconsistentCampaign();
  if (winner.creationFingerprint !== expected)
    throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED' });
  return { campaignRunId: winner.id, created: false };
}

@Injectable()
export class CampaignsService {
  constructor(
    @Inject(CurrentUserService) private readonly current: CurrentUserService,
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(CampaignRepository) private readonly repository: CampaignRepository,
  ) {}

  catalog() {
    return withUser(this.current, async () => this.content.campaigns().map(campaignDto));
  }

  private definition(run: CampaignRecord) {
    return this.content.savedCampaign(run.campaignId, run.contentVersion);
  }

  list() {
    return withUser(this.current, async (userId) => {
      const runs = await this.repository.list(userId);
      return runs.map((run) => campaignSummary(run, this.definition(run)));
    });
  }

  detail(id: string) {
    return withUser(this.current, async (userId) => {
      const run = await this.repository.find(userId, id);
      if (!run) throw new NotFoundException({ code: 'CAMPAIGN_RUN_NOT_FOUND' });
      return campaignDetail(run, this.definition(run));
    });
  }

  create(body: unknown, rawHeaders: readonly string[]) {
    return withUser(this.current, async (userId) => {
      const { key, payload } = parseCreation(body, rawHeaders);
      const digest = fingerprint(payload);
      const previous = await this.repository.creation(userId, key);
      // Un reintento confirmado no depende del catálogo que se ofrece hoy.
      if (previous) return replay(previous, digest);

      const { campaignId, contentVersion, protagonist } = payload;
      try {
        const campaignRunId = await this.repository.insert(() => {
          const def = this.content.campaign(campaignId);
          if (def.contentVersion !== contentVersion)
            throw new ConflictException({ code: 'CAMPAIGN_CONTENT_CHANGED' });
          if (!def.classes.includes(protagonist.classId))
            throw new UnprocessableEntityException({ code: 'CLASS_NOT_AVAILABLE' });
          const hero = createProtagonist(protagonist);
          const { narrative } = this.content.savedCampaign(campaignId, contentVersion);
          if (!narrative) inconsistentCampaign();
          const position = createNarrativeState(narrative);
          checkPosition(narrative, position, protagonist.classId);
          return {
            run: {
              ...position,
              userId,
              campaignId,
              contentVersion,
              rulesetVersion: def.rulesetVersion,
              progressionMode: def.progressionMode,
              creationKey: key,
              creationFingerprint: digest,
            },
            hero,
          };
        });
        return { campaignRunId, created: true };
      } catch (error) {
        // Solo después del rollback se puede consultar al ganador en una transacción nueva.
        if (!isCreationConflict(error)) throw error;
        return replay(await this.repository.creation(userId, key), digest);
      }
    });
  }
}
