import { HttpException, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';

const messages: Record<string, string> = {
  INVALID_IDEMPOTENCY_KEY: 'Se requiere una única clave de idempotencia válida.',
  INVALID_CAMPAIGN_RUN_ID: 'El identificador de partida no es válido.',
  INVALID_REQUEST: 'La solicitud no tiene el formato esperado.',
  DEV_ACCESS_DISABLED: 'El acceso de desarrollo está deshabilitado.',
  DEV_USER_NOT_FOUND: 'No se encontró el usuario de desarrollo.',
  CAMPAIGN_RUN_NOT_FOUND: 'No se encontró la partida.',
  CAMPAIGN_NOT_FOUND: 'No se encontró la campaña.',
  IDEMPOTENCY_KEY_REUSED: 'La clave ya se utilizó para otra solicitud.',
  CAMPAIGN_CONTENT_CHANGED: 'La edición ha cambiado. Vuelve a consultar el catálogo.',
  NARRATIVE_NOT_AVAILABLE: 'No hay decisiones disponibles en este momento.',
  CAMPAIGN_VERSION_CONFLICT: 'La partida ha cambiado. Consulta la versión actual.',
  CAMPAIGN_NOT_ACTIVE: 'La partida no está activa.',
  CLASS_NOT_AVAILABLE: 'Esta clase no está disponible en la campaña.',
  CHOICE_NOT_AVAILABLE: 'Esta opción no está disponible.',
  CAMPAIGN_STATE_INCONSISTENT: 'No se pudo verificar el estado de la partida.',
  DATABASE_UNAVAILABLE: 'La base de datos no está disponible temporalmente.',
};

export function campaignHttpError(error: HttpException) {
  const response = error.getResponse();
  const candidate = typeof response === 'object' && 'code' in response ? response.code : undefined;
  const status = error.getStatus();
  const code =
    typeof candidate === 'string' && Object.hasOwn(messages, candidate)
      ? candidate
      : status >= 500
        ? 'CAMPAIGN_STATE_INCONSISTENT'
        : 'INVALID_REQUEST';
  if (status >= 500) {
    const cause = error.cause;
    // El diagnóstico distingue fallos inesperados sin registrar nombres ni mensajes arbitrarios.
    const prismaCode =
      cause instanceof Prisma.PrismaClientKnownRequestError
        ? cause.code
        : cause instanceof Prisma.PrismaClientInitializationError
          ? cause.errorCode
          : undefined;
    const category =
      candidate === 'CAMPAIGN_STATE_INCONSISTENT' || candidate === 'DATABASE_UNAVAILABLE'
        ? candidate
        : prismaCode
          ? 'DATABASE_ERROR'
          : 'UNEXPECTED_ERROR';
    Logger.error(
      { category, ...(prismaCode && /^P\d{4}$/.test(prismaCode) ? { prismaCode } : {}) },
      'CampaignsModule',
    );
  }
  return new HttpException({ code, message: messages[code] }, status);
}
