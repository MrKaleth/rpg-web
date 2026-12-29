import { AsyncSubject, type Observable, share } from 'rxjs';

// Se comparte solo esta operación. Desuscribirse antes de recibir respuesta cancela la petición.
export function once<T>(request: Observable<T>): Observable<T> {
  return request.pipe(
    share({
      connector: () => new AsyncSubject<T>(),
      resetOnComplete: false,
      resetOnError: false,
    }),
  );
}
