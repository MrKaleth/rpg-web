import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { CombatModule } from './modules/combat/combat.module.js';
import { PartyModule } from './modules/party/party.module.js';

@Module({
  imports: [PartyModule, CombatModule],
  controllers: [HealthController],
})
export class AppModule {}
