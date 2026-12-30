import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { rethrowDatabaseError } from '../../database/database-errors.js';
import { PrismaService } from '../../database/prisma.service.js';
import { CurrentUserService } from '../users/current-user.service.js';
import type { PartyResponseDto } from './dto/party-response.dto.js';
import { PartyMapper } from './party.mapper.js';
import { checkClassicOrdinal, classicParty, partySelect } from './party.query.js';

@Injectable()
export class PartyService {
  constructor(
    @Inject(CurrentUserService) private readonly currentUser: CurrentUserService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async getParty(): Promise<PartyResponseDto> {
    try {
      const userId = await this.currentUser.getCurrentUserId();
      const party = await this.prisma.client.$transaction(
        (tx) => tx.party.findFirst({ where: classicParty(userId), select: partySelect }),
        { isolationLevel: 'RepeatableRead' },
      );
      if (!party) throw new NotFoundException({ code: 'PARTY_NOT_FOUND' });
      for (const character of party.characters) checkClassicOrdinal(character.protagonistOrdinal);
      return PartyMapper.toResponse(party);
    } catch (error) {
      rethrowDatabaseError(error);
    }
  }
}
