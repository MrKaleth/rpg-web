import {
  BadRequestException,
  Catch,
  type ArgumentsHost,
  type INestApplication,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request } from 'express';

// El parser de Express puede rechazar el JSON antes de llegar al controlador y a sus pipes.
@Catch(BadRequestException)
class RequestErrorFilter extends BaseExceptionFilter<BadRequestException> {
  override catch(error: BadRequestException, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<Request>();
    const combat = /^\/api\/combats(?:\/|$)/i.test(request.path);
    const campaign = /^\/api\/(?:campaigns|campaign-runs)(?:\/|$)/i.test(request.path);
    if (combat || campaign || /^\/api\/(?:adventures|adventure-runs)(?:\/|$)/i.test(request.path)) {
      if (error.cause instanceof SyntaxError) {
        return super.catch(new BadRequestException({ code: 'INVALID_REQUEST' }), host);
      }
      if (error.cause instanceof URIError) {
        return super.catch(
          new BadRequestException({
            code: campaign
              ? 'INVALID_CAMPAIGN_RUN_ID'
              : combat
                ? 'INVALID_COMBAT_ID'
                : 'INVALID_ADVENTURE_RUN_ID',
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
