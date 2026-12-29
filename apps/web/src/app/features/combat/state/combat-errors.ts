import { HttpErrorResponse } from '@angular/common/http';

export interface CombatApiError {
  status: number;
  code: string | null;
}

export function classifyError(error: unknown): CombatApiError {
  if (!(error instanceof HttpErrorResponse)) return { status: 0, code: null };
  const body: unknown = error.error;
  const code =
    body && typeof body === 'object' && 'code' in body && typeof body.code === 'string'
      ? body.code
      : null;
  return { status: error.status, code };
}

export function rejectedAction(code: string | null, actor: string): string {
  switch (code) {
    case 'INVALID_TARGET':
    case 'INVALID_TARGET_COUNT':
      return 'El objetivo no es válido para esa habilidad. Elige otro objetivo.';
    case 'INSUFFICIENT_RESOURCES':
      return `${actor} no dispone de recursos suficientes. Elige otra habilidad.`;
    case 'INSUFFICIENT_ACTIONS':
      return `${actor} ya no tiene acciones disponibles. Actualiza el combate.`;
    case 'ABILITY_NOT_KNOWN':
    case 'UNKNOWN_ABILITY':
      return `${actor} no puede usar esa habilidad. Elige otra acción.`;
    default:
      return 'El combate no admite esa decisión. Elige otra acción o actualiza la partida.';
  }
}

export function uncertain({ status }: CombatApiError): boolean {
  // Incluye respuestas del proxy que no se han podido interpretar como JSON.
  return status < 400 || status === 408 || status >= 500;
}

export function failureMessage({ status, code }: CombatApiError): string {
  switch (status) {
    case 400:
      return code === 'INVALID_COMBAT_ID'
        ? 'El enlace de combate no es válido.'
        : 'No se pudo interpretar la petición. Vuelve a consultar el combate.';
    case 403:
      return 'El acceso al entorno de desarrollo está deshabilitado.';
    case 404:
      if (code === 'DEV_USER_NOT_FOUND') return 'No se encontró el usuario de desarrollo.';
      if (code === 'PARTY_NOT_FOUND') return 'El usuario todavía no tiene un grupo.';
      return 'No se ha encontrado el combate solicitado.';
    case 409:
      if (code === 'PARTY_NOT_READY') return 'El grupo no está preparado. Revisa Mi grupo.';
      if (code === 'ACTIVE_ADVENTURE_EXISTS')
        return 'Hay una aventura en curso sin un combate que se pueda recuperar.';
      return 'No se puede iniciar el combate en este momento.';
    case 500:
      switch (code) {
        case 'INVALID_COMBAT_SNAPSHOT':
          return 'No se puede leer el estado guardado del combate.';
        case 'UNSUPPORTED_SNAPSHOT_VERSION':
          return 'La versión del combate guardado no es compatible.';
        case 'CONTENT_VERSION_NOT_FOUND':
        case 'CONTENT_NOT_FOUND':
          return 'El contenido de este combate ya no está disponible.';
        case 'COMBAT_ENGINE_ERROR':
          return 'El servidor no pudo resolver el combate.';
        default:
          return 'El servidor encontró un problema al consultar el combate.';
      }
    case 503:
      return 'El servicio de combate no está disponible temporalmente.';
    default:
      return 'No se ha podido conectar con el servidor. Comprueba la conexión.';
  }
}
