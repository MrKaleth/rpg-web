import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { UsersModule } from '../users/users.module.js';
import { PartyController } from './party.controller.js';
import { PartyService } from './party.service.js';

@Module({
  imports: [PrismaModule, UsersModule],
  controllers: [PartyController],
  providers: [PartyService],
})
export class PartyModule {}
