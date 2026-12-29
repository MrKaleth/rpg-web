// UUID de la API, incluidos los valores nil y max que acepta el esquema de entrada.
const uuid =
  /^([a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;

export function isUuid(id: string): boolean {
  return uuid.test(id);
}
