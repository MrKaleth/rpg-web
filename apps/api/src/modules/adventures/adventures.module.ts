import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { UsersModule } from '../users/users.module.js';
import { ContentModule } from '../content/content.module.js';
import { CombatModule } from '../combat/combat.module.js';
import { AdventuresController } from './adventures.controller.js';
import { AdventureRunRepository } from './adventure-run.repository.js';
import { AdventuresService } from './adventures.service.js';
@Module({
  imports: [PrismaModule, UsersModule, ContentModule, CombatModule],
  controllers: [AdventuresController],
  providers: [AdventureRunRepository, AdventuresService],
})
export class AdventuresModule {}
