import {
  Body,
  Controller,
  Get,
  Header,
  HttpStatus,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { DecisionsService } from './decisions.service.js';
import { runId } from './campaign-request.js';
import { StrictRequestGuard, parse } from '../strict-request.js';
import type {
  CampaignDetailDto,
  CampaignDto,
  CampaignSummaryDto,
  CreatedCampaignDto,
  DecisionDto,
} from './campaign-response.dto.js';
import { CampaignsService } from './campaigns.service.js';

@Controller('campaigns')
@UseGuards(StrictRequestGuard)
export class CampaignsController {
  constructor(@Inject(CampaignsService) private readonly service: CampaignsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  catalog(): Promise<CampaignDto[]> {
    return this.service.catalog();
  }
}

@Controller('campaign-runs')
export class CampaignRunsController {
  constructor(
    @Inject(CampaignsService) private readonly service: CampaignsService,
    @Inject(DecisionsService) private readonly decisions: DecisionsService,
  ) {}

  @Post(':campaignRunId/decisions')
  @Header('Cache-Control', 'no-store')
  @HttpCode(HttpStatus.OK)
  decide(
    @Param('campaignRunId') id: string,
    @Body() body: unknown,
    @Req() request: Request,
  ): Promise<DecisionDto> {
    return this.decisions.decide(
      id,
      request.is('application/json') ? body : undefined,
      request.rawHeaders,
      request.query,
    );
  }

  @UseGuards(StrictRequestGuard)
  @Get()
  @Header('Cache-Control', 'no-store')
  list(): Promise<CampaignSummaryDto[]> {
    return this.service.list();
  }

  @UseGuards(StrictRequestGuard)
  @Get(':campaignRunId')
  @Header('Cache-Control', 'no-store')
  detail(@Param('campaignRunId') id: string): Promise<CampaignDetailDto> {
    return this.service.detail(parse(runId, id, 'INVALID_CAMPAIGN_RUN_ID'));
  }

  @UseGuards(StrictRequestGuard)
  @Post()
  async create(
    @Req() request: Request,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CreatedCampaignDto> {
    const { campaignRunId, created } = await this.service.create(body, request.rawHeaders);
    response.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    response.setHeader('Location', '/api/campaign-runs/' + campaignRunId);
    return { campaignRunId };
  }
}
