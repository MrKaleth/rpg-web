import { classifyError } from '../../../shared/http/request-error';

export interface CampaignReadError {
  message: string;
  retryable: boolean;
}

export const invalidLink = {
  message: 'El enlace de la partida no es válido.',
  retryable: false,
};

export function readError(error: unknown): CampaignReadError {
  const { status, code } = classifyError(error);
  switch (status) {
    case 400:
      return invalidLink;
    case 403:
      return {
        message: 'El acceso a las campañas solo está disponible en desarrollo.',
        retryable: false,
      };
    case 404:
      return {
        message:
          code === 'DEV_USER_NOT_FOUND'
            ? 'No se encontró la cuenta de desarrollo.'
            : 'No se encontró esta partida en tu cuenta.',
        retryable: false,
      };
    case 500:
      return { message: 'El servidor no pudo recuperar los datos de campaña.', retryable: true };
    case 503:
      return { message: 'Las campañas no están disponibles en este momento.', retryable: true };
    default:
      return {
        message: 'No se pudieron cargar los datos. Comprueba la conexión e inténtalo de nuevo.',
        retryable: true,
      };
  }
}
