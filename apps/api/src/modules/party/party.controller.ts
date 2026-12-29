import { Controller, Get, Header, Inject } from '@nestjs/common';
import type { PartyResponseDto } from './dto/party-response.dto.js';
import { PartyService } from './party.service.js';

@Controller('party')
export class PartyController {
  constructor(@Inject(PartyService) private readonly partyService: PartyService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  getParty(): Promise<PartyResponseDto> {
    return this.partyService.getParty();
  }
}
