import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { ContentModule } from '../content/content.module.js';
import { UsersModule } from '../users/users.module.js';
import { CombatController } from './combat.controller.js';
import { CombatRepository } from './combat.repository.js';
import { CombatService } from './combat.service.js';
import { CombatantFactory } from './combatant.factory.js';
import { ServerDiceRoller } from './dice-roller.js';

@Module({
  imports: [PrismaModule, UsersModule, ContentModule],
  controllers: [CombatController],
  providers: [CombatRepository, CombatService, CombatantFactory, ServerDiceRoller],
  exports: [CombatService, CombatantFactory, ServerDiceRoller],
})
export class CombatModule {}
