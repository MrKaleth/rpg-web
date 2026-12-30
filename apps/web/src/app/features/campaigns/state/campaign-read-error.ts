import { HttpErrorResponse } from '@angular/common/http';
import { CampaignContractError } from '../data-access/campaign-response';
import { hasFields } from '../models/campaign.model';

const operations = ['catalog', 'list', 'detail', 'create', 'decision'] as const;
type CampaignOperation = (typeof operations)[number];

function applies(status: number, ...allowed: CampaignOperation[]) {
  return { status, allowed };
}

const contracts = {
  INVALID_IDEMPOTENCY_KEY: applies(400, 'create', 'decision'),
  INVALID_CAMPAIGN_RUN_ID: applies(400, 'detail', 'decision'),
  INVALID_REQUEST: applies(400, ...operations),
  DEV_ACCESS_DISABLED: applies(403, ...operations),
  DEV_USER_NOT_FOUND: applies(404, ...operations),
  CAMPAIGN_RUN_NOT_FOUND: applies(404, 'detail', 'decision'),
  CAMPAIGN_NOT_FOUND: applies(404, 'create'),
  IDEMPOTENCY_KEY_REUSED: applies(409, 'create', 'decision'),
  CAMPAIGN_CONTENT_CHANGED: applies(409, 'create'),
  NARRATIVE_NOT_AVAILABLE: applies(409, 'decision'),
  CAMPAIGN_VERSION_CONFLICT: applies(409, 'decision'),
  CAMPAIGN_NOT_ACTIVE: applies(409, 'decision'),
  CLASS_NOT_AVAILABLE: applies(422, 'create'),
  CHOICE_NOT_AVAILABLE: applies(422, 'decision'),
  CAMPAIGN_STATE_INCONSISTENT: applies(500, ...operations),
  DATABASE_UNAVAILABLE: applies(503, ...operations),
};

function knownCode(code: unknown): code is keyof typeof contracts {
  return typeof code === 'string' && Object.hasOwn(contracts, code);
}

// Un estado aislado o una página del proxy no prueban el rechazo de la intención.
export function campaignError(error: unknown, operation: CampaignOperation) {
  if (!(error instanceof HttpErrorResponse)) return null;
  const body: unknown = error.error;
  if (
    !hasFields(body, 'code', 'message') ||
    !knownCode(body.code) ||
    typeof body.message !== 'string' ||
    !body.message.trim()
  )
    return null;
  const { status, allowed } = contracts[body.code];
  if (status !== error.status || !allowed.includes(operation)) return null;
  return { status, code: body.code };
}

export interface CampaignReadError {
  message: string;
  retryable: boolean;
}

export const invalidLink = {
  message: 'El enlace de la partida no es válido.',
  retryable: false,
};

// El forkJoin de la biblioteca agrupa catálogo y listado, con los mismos códigos aplicables.
export function readError(
  error: unknown,
  operation: CampaignOperation = 'list',
): CampaignReadError {
  const failure = campaignError(error, operation);
  if (
    error instanceof CampaignContractError ||
    (!failure && error instanceof HttpErrorResponse && error.status > 0)
  ) {
    return {
      message: 'No se pudieron verificar los datos recibidos de la campaña.',
      retryable: true,
    };
  }
  switch (failure?.code) {
    case 'INVALID_CAMPAIGN_RUN_ID':
      return invalidLink;
    case 'INVALID_REQUEST':
    case 'INVALID_IDEMPOTENCY_KEY':
      return { message: 'No se pudo validar la solicitud.', retryable: false };
    case 'DEV_ACCESS_DISABLED':
      return {
        message: 'El acceso a las campañas solo está disponible en desarrollo.',
        retryable: false,
      };
    case 'DEV_USER_NOT_FOUND':
      return { message: 'No se encontró la cuenta de desarrollo.', retryable: false };
    case 'CAMPAIGN_RUN_NOT_FOUND':
      return { message: 'No se encontró esta partida en tu cuenta.', retryable: false };
    case 'CAMPAIGN_NOT_FOUND':
      return { message: 'La campaña ya no está disponible.', retryable: true };
    case 'CAMPAIGN_STATE_INCONSISTENT':
      return { message: 'El servidor no pudo recuperar los datos de campaña.', retryable: true };
    case 'DATABASE_UNAVAILABLE':
      return { message: 'Las campañas no están disponibles en este momento.', retryable: true };
    default:
      return {
        message: 'No se pudieron cargar los datos. Comprueba la conexión e inténtalo de nuevo.',
        retryable: true,
      };
  }
}
