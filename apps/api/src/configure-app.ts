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
class CombatRequestErrorFilter extends BaseExceptionFilter<BadRequestException> {
  override catch(error: BadRequestException, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<Request>();
    if (/^\/api\/combats(?:\/|$)/i.test(request.path)) {
      if (error.cause instanceof SyntaxError) {
        return super.catch(new BadRequestException({ code: 'INVALID_REQUEST' }), host);
      }
      if (error.cause instanceof URIError) {
        return super.catch(new BadRequestException({ code: 'INVALID_COMBAT_ID' }), host);
      }
    }
    return super.catch(error, host);
  }
}

export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new CombatRequestErrorFilter(app.getHttpAdapter()));
}
