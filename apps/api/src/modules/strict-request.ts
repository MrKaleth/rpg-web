import { BadRequestException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { ZodType } from 'zod';
export class StrictRequestGuard implements CanActivate {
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

export function parse<T>(schema: ZodType<T>, value: unknown, code = 'INVALID_REQUEST'): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException({ code });
  return result.data;
}
