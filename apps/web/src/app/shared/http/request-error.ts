import { HttpErrorResponse } from '@angular/common/http';

export interface RequestError {
  status: number;
  code: string | null;
}

export function classifyError(error: unknown): RequestError {
  if (!(error instanceof HttpErrorResponse)) return { status: 0, code: null };
  const body: unknown = error.error;
  const code =
    body && typeof body === 'object' && 'code' in body && typeof body.code === 'string'
      ? body.code
      : null;
  return { status: error.status, code };
}

export function uncertain({ status }: RequestError): boolean {
  // Incluye respuestas del proxy que no se han podido interpretar como JSON.
  return status < 400 || status === 408 || status >= 500;
}
