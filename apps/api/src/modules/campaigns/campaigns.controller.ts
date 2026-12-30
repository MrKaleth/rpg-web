import {
  Body,
  Controller,
  Get,
  Header,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { StrictRequestGuard, parse } from '../strict-request.js';
import type {
  CampaignDetailDto,
  CampaignDto,
  CampaignSummaryDto,
  CreatedCampaignDto,
} from './campaign-response.dto.js';
import { CampaignsService } from './campaigns.service.js';

@Controller('campaigns')
@UseGuards(StrictRequestGuard)
export class CampaignsController {
  constructor(@Inject(CampaignsService) private readonly service: CampaignsService) {}

  @Get()
  catalog(): Promise<CampaignDto[]> {
    return this.service.catalog();
  }
}

const runId = z.uuid().toLowerCase();

@Controller('campaign-runs')
@UseGuards(StrictRequestGuard)
export class CampaignRunsController {
  constructor(@Inject(CampaignsService) private readonly service: CampaignsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(): Promise<CampaignSummaryDto[]> {
    return this.service.list();
  }

  @Get(':campaignRunId')
  @Header('Cache-Control', 'no-store')
  detail(@Param('campaignRunId') id: string): Promise<CampaignDetailDto> {
    return this.service.detail(parse(runId, id, 'INVALID_CAMPAIGN_RUN_ID'));
  }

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
