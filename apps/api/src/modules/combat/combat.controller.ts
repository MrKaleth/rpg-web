import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { StrictRequestGuard, parse } from '../strict-request.js';
import { CombatService } from './combat.service.js';
import type { CombatResponseDto } from './dto/combat-response.dto.js';
import {
  actionRequestSchema,
  combatIdSchema,
  createCombatSchema,
} from './schemas/combat-request.js';

@Controller('combats')
@UseGuards(StrictRequestGuard)
export class CombatController {
  constructor(@Inject(CombatService) private readonly service: CombatService) {}

  @Post()
  create(@Body() body: unknown): Promise<CombatResponseDto> {
    parse(createCombatSchema, body);
    return this.service.create();
  }

  @Get('active')
  async getActive(
    @Res({ passthrough: true }) response: Response,
  ): Promise<CombatResponseDto | null> {
    const combat = await this.service.getActive();
    if (combat === null) response.status(HttpStatus.NO_CONTENT);
    return combat;
  }

  @Get(':combatId')
  getById(@Param('combatId') combatId: string): Promise<CombatResponseDto> {
    return this.service.getById(parse(combatIdSchema, combatId, 'INVALID_COMBAT_ID'));
  }

  @Post(':combatId/actions')
  @HttpCode(HttpStatus.OK)
  act(@Param('combatId') combatId: string, @Body() body: unknown): Promise<CombatResponseDto> {
    return this.service.act(
      parse(combatIdSchema, combatId, 'INVALID_COMBAT_ID'),
      parse(actionRequestSchema, body),
    );
  }
}
