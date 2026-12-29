import {
  BadRequestException,
  Body,
  type CanActivate,
  Controller,
  type ExecutionContext,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ZodType } from 'zod';
import { CombatService } from './combat.service.js';
import type { CombatResponseDto } from './dto/combat-response.dto.js';
import {
  actionRequestSchema,
  combatIdSchema,
  createCombatSchema,
} from './schemas/combat-request.js';

class CombatRequestGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const hasBody =
      Number(request.headers['content-length']) > 0 || !!request.headers['transfer-encoding'];
    if (
      Object.keys(request.query).length ||
      (hasBody && (request.method !== 'POST' || !request.is('application/json')))
    ) {
      throw new BadRequestException({ code: 'INVALID_REQUEST' });
    }
    return true;
  }
}

function parse<T>(schema: ZodType<T>, value: unknown, code = 'INVALID_REQUEST'): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException({ code });
  return result.data;
}

@Controller('combats')
@UseGuards(CombatRequestGuard)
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
