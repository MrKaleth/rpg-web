import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { PartyModule } from './modules/party/party.module.js';

@Module({
  imports: [PartyModule],
  controllers: [HealthController],
})
export class AppModule {}
