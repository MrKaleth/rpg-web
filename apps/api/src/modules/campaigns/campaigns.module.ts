import { DecisionsService } from './decisions.service.js';
import { DecisionRepository } from './decision.repository.js';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { ContentModule } from '../content/content.module.js';
import { UsersModule } from '../users/users.module.js';
import { CampaignRepository } from './campaign.repository.js';
import { CampaignsController, CampaignRunsController } from './campaigns.controller.js';
import { CampaignsService } from './campaigns.service.js';

@Module({
  imports: [PrismaModule, ContentModule, UsersModule],
  controllers: [CampaignsController, CampaignRunsController],
  providers: [CampaignsService, CampaignRepository, DecisionsService, DecisionRepository],
})
export class CampaignsModule {}
