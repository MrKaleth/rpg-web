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
import { AdventuresService } from './adventures.service.js';
import type {
  AdventureDto,
  AdventureRunResponseDto,
  EncounterResponseDto,
} from './dto/adventure-response.dto.js';
import { runIdSchema, startRunSchema, decisionSchema } from './schemas/adventure-request.js';

@Controller()
@UseGuards(StrictRequestGuard)
export class AdventuresController {
  constructor(@Inject(AdventuresService) private readonly service: AdventuresService) {}
  @Get('adventures')
  catalog(): Promise<AdventureDto[]> {
    return this.service.catalog();
  }
  @Post('adventure-runs')
  start(@Body() body: unknown): Promise<EncounterResponseDto> {
    return this.service.start(parse(startRunSchema, body).adventureId);
  }
  @Get('adventure-runs/active')
  async active(
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdventureRunResponseDto | null> {
    const run = await this.service.getActive();
    if (!run) response.status(HttpStatus.NO_CONTENT);
    return run;
  }
  @Get('adventure-runs/:runId')
  getById(@Param('runId') id: string): Promise<AdventureRunResponseDto> {
    return this.service.getById(parse(runIdSchema, id, 'INVALID_ADVENTURE_RUN_ID'));
  }
  @Post('adventure-runs/:runId/continue')
  continue(@Param('runId') id: string, @Body() body: unknown): Promise<EncounterResponseDto> {
    return this.service.continue(
      parse(runIdSchema, id, 'INVALID_ADVENTURE_RUN_ID'),
      parse(decisionSchema, body),
    );
  }
  @Post('adventure-runs/:runId/abandon')
  @HttpCode(HttpStatus.OK)
  abandon(@Param('runId') id: string, @Body() body: unknown): Promise<AdventureRunResponseDto> {
    return this.service.abandon(
      parse(runIdSchema, id, 'INVALID_ADVENTURE_RUN_ID'),
      parse(decisionSchema, body),
    );
  }
}
