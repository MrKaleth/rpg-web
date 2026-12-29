import {
  HttpException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { CurrentUserService } from '../users/current-user.service.js';
import type { PartyResponseDto } from './dto/party-response.dto.js';
import { PartyMapper } from './party.mapper.js';
import { partySelect } from './party.query.js';

function isDatabaseUnavailable(error: unknown): boolean {
  const code =
    error instanceof Prisma.PrismaClientInitializationError
      ? error.errorCode
      : error instanceof Prisma.PrismaClientKnownRequestError
        ? error.code
        : undefined;
  return code !== undefined && ['P1001', 'P1002', 'P1017', 'P2024', 'P2037'].includes(code);
}

@Injectable()
export class PartyService {
  constructor(
    @Inject(CurrentUserService) private readonly currentUser: CurrentUserService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async getParty(): Promise<PartyResponseDto> {
    try {
      const userId = await this.currentUser.getCurrentUserId();
      const party = await this.prisma.client.party.findUnique({
        where: { userId },
        select: partySelect,
      });
      if (!party) throw new NotFoundException({ code: 'PARTY_NOT_FOUND' });
      return PartyMapper.toResponse(party);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (isDatabaseUnavailable(error)) {
        throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE' }, { cause: error });
      }
      throw new InternalServerErrorException({ code: 'INTERNAL_SERVER_ERROR' }, { cause: error });
    }
  }
}
