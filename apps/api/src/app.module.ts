import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { AdventuresModule } from './modules/adventures/adventures.module.js';
import { CampaignsModule } from './modules/campaigns/campaigns.module.js';
import { CombatModule } from './modules/combat/combat.module.js';
import { PartyModule } from './modules/party/party.module.js';

@Module({
  imports: [PartyModule, CombatModule, AdventuresModule, CampaignsModule],
  controllers: [HealthController],
})
export class AppModule {}
