import {
  HttpException,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ProgressionError } from '@rpg/engine';
import { Prisma } from '../generated/prisma/client.js';

export function rethrowDatabaseError(error: unknown): never {
  if (error instanceof HttpException) throw error;
  if (error instanceof ProgressionError)
    throw new InternalServerErrorException({ code: error.code }, { cause: error });
  const code =
    error instanceof Prisma.PrismaClientInitializationError
      ? error.errorCode
      : error instanceof Prisma.PrismaClientKnownRequestError
        ? error.code
        : undefined;
  if (code && ['P1001', 'P1002', 'P1017', 'P2024', 'P2037'].includes(code)) {
    throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE' }, { cause: error });
  }
  throw new InternalServerErrorException({ code: 'INTERNAL_SERVER_ERROR' }, { cause: error });
}
