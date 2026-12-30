import {
  BadRequestException,
  Catch,
  HttpException,
  type ArgumentsHost,
  type INestApplication,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request } from 'express';
import { idempotencyKey } from './modules/campaigns/campaign-request.js';
import { campaignHttpError } from './modules/campaigns/campaign-http-error.js';

// El parser de Express puede rechazar el JSON antes de llegar al controlador y a sus pipes.
@Catch(HttpException)
class RequestErrorFilter extends BaseExceptionFilter<HttpException> {
  override catch(error: HttpException, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<Request>();
    const combat = /^\/api\/combats(?:\/|$)/i.test(request.path);
    const campaign = /^\/api\/(?:campaigns|campaign-runs)(?:\/|$)/i.test(request.path);
    if (campaign) {
      // Nest conserva como causa el rechazo de Express, incluido tamaño o codificación.
      if (error.cause instanceof Error && [400, 413, 415].includes(error.getStatus())) {
        error = new BadRequestException({
          code: error.cause instanceof URIError ? 'INVALID_CAMPAIGN_RUN_ID' : 'INVALID_REQUEST',
        });
        // Express puede fallar antes del controlador. También aquí la cabecera tiene prioridad.
        if (
          request.method === 'POST' &&
          /^\/api\/campaign-runs\/[^/]+\/decisions\/?$/i.test(request.path)
        ) {
          try {
            idempotencyKey(request.rawHeaders);
          } catch (cause) {
            if (!(cause instanceof BadRequestException)) throw cause;
            error = cause;
          }
        }
      }
      return super.catch(campaignHttpError(error), host);
    }
    if (
      error instanceof BadRequestException &&
      (combat || /^\/api\/(?:adventures|adventure-runs)(?:\/|$)/i.test(request.path))
    ) {
      if (error.cause instanceof SyntaxError) {
        return super.catch(new BadRequestException({ code: 'INVALID_REQUEST' }), host);
      }
      if (error.cause instanceof URIError) {
        return super.catch(
          new BadRequestException({
            code: combat ? 'INVALID_COMBAT_ID' : 'INVALID_ADVENTURE_RUN_ID',
          }),
          host,
        );
      }
    }
    return super.catch(error, host);
  }
}

export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new RequestErrorFilter(app.getHttpAdapter()));
}
