import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { CurrentUserService } from './current-user.service.js';

@Module({
  imports: [PrismaModule],
  providers: [CurrentUserService],
  exports: [CurrentUserService],
})
export class UsersModule {}
