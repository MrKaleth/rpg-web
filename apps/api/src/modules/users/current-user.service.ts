import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { rethrowDatabaseError } from '../../database/database-errors.js';
import { PrismaService } from '../../database/prisma.service.js';

@Injectable()
export class CurrentUserService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async getCurrentUserId(): Promise<string> {
    if (process.env['NODE_ENV'] !== 'development') {
      throw new ForbiddenException({ code: 'DEV_ACCESS_DISABLED' });
    }

    const username = process.env['DEV_USERNAME']?.trim() || 'dev_player';
    const user = await this.prisma.client.user.findUnique({
      where: { username },
      select: { id: true },
    });
    if (!user) throw new NotFoundException({ code: 'DEV_USER_NOT_FOUND' });
    return user.id;
  }
}

export async function withUser<T>(
  user: CurrentUserService,
  operation: (userId: string) => Promise<T>,
): Promise<T> {
  try {
    return await operation(await user.getCurrentUserId());
  } catch (error) {
    rethrowDatabaseError(error);
  }
}
