# Contratos REST

Las dos consultas son de solo lectura, se envían sin cuerpo y devuelven JSON. En desarrollo, Angular usa rutas relativas bajo `/api` y el proxy las reenvía a NestJS.

## `GET /api/health`

Devuelve **200 OK** cuando la API ejecuta `getEngineInfo()`. Los campos `status` y `engine.name` son cadenas. Esta consulta funciona con independencia de PostgreSQL. Para verificar la conexión a la base de datos usa `npm run db:check`.

```json
{ "status": "ok", "engine": { "name": "@rpg/engine" } }
```

## `GET /api/party`

La pantalla [Mi grupo](http://localhost:4200/party) consulta el grupo del usuario actual con todos sus personajes activos y en reserva.

### Acceso provisional

Solo con `NODE_ENV=development`, `CurrentUserService` busca en PostgreSQL el usuario indicado por `DEV_USERNAME` en el entorno de la API o en el `.env` raíz. Si falta el valor o solo contiene espacios, usa `dev_player`. La consulta nunca crea usuarios ni grupos.

Todos los clientes del mismo servidor de desarrollo consultan la misma identidad. Este mecanismo provisional carece de autenticación. La ruta no admite identificadores de usuario ni de grupo. El servidor ignora cualquier selección enviada en la cadena de consulta o las cabeceras.

### Respuesta correcta

Si existe el grupo, la API devuelve **200 OK**, incluso si está vacío. El ejemplo usa UUID ficticios y muestra un solo personaje por brevedad. El [seed de desarrollo](database.md#seed-y-comprobaciones) incluye también a Lyra y Aldren.

```json
{
  "id": "60de3629-02e6-4128-88e6-e1baa7ca6892",
  "name": "Dev Party",
  "gold": 0,
  "characters": [
    {
      "id": "b9c9b174-a281-4d6c-a105-da153609e504",
      "name": "Dario",
      "classId": "fighter",
      "companionId": null,
      "isProtagonist": true,
      "partySlot": 0,
      "level": 1,
      "experience": 0,
      "maxHp": 12,
      "attributes": {
        "strength": 16,
        "dexterity": 12,
        "constitution": 14,
        "intelligence": 10,
        "wisdom": 13,
        "charisma": 8
      }
    }
  ]
}
```

Todos los campos del [grupo](../apps/api/src/modules/party/dto/party-response.dto.ts) y de cada [personaje](../apps/api/src/modules/party/dto/character-response.dto.ts) están presentes. Solo `companionId` y `partySlot` admiten `null`.

| Objeto            | Campos                         | Tipo y significado                                                                             |
| ----------------- | ------------------------------ | ---------------------------------------------------------------------------------------------- |
| Grupo y personaje | `id`, `name`                   | Cadenas con el UUID y el nombre de cada entidad.                                               |
| Grupo             | `gold`                         | Entero no negativo con el oro compartido.                                                      |
| Grupo             | `characters`                   | Lista de personajes. Vale `[]` si el grupo está vacío.                                         |
| Personaje         | `classId`                      | Cadena con el identificador de contenido de la clase.                                          |
| Personaje         | `companionId`                  | Cadena con el identificador del compañero o `null`. El protagonista siempre tiene `null`.      |
| Personaje         | `isProtagonist`                | Booleano que identifica al protagonista.                                                       |
| Personaje         | `partySlot`                    | Entero desde 0 para un personaje activo o `null` si está en reserva.                           |
| Personaje         | `level`, `experience`, `maxHp` | Enteros que indican nivel (1–20), experiencia acumulada (≥ 0) y puntos de golpe máximos (> 0). |
| Personaje         | `attributes`                   | Objeto con los seis atributos del ejemplo, todos enteros positivos.                            |

El servidor ordena primero a los personajes activos por `partySlot` ascendente. **La posición 0 es activa.** Después aparecen las reservas por `name` ascendente y, en caso de empate, por `id` ascendente.

### Errores de la consulta de grupo

El cuerpo de error contiene únicamente el código estable `code`. Angular puede distinguir los dos casos de **404** y mostrar el mensaje correspondiente.

```json
{ "code": "PARTY_NOT_FOUND" }
```

| HTTP | `code`                  | Causa                                                         |
| ---- | ----------------------- | ------------------------------------------------------------- |
| 403  | `DEV_ACCESS_DISABLED`   | El acceso provisional está deshabilitado fuera de desarrollo. |
| 404  | `DEV_USER_NOT_FOUND`    | Falta el usuario de desarrollo configurado.                   |
| 404  | `PARTY_NOT_FOUND`       | El usuario existe y aún carece de grupo.                      |
| 500  | `INTERNAL_SERVER_ERROR` | El servidor encontró un error inesperado.                     |
| 503  | `DATABASE_UNAVAILABLE`  | La API detectó que la base de datos no está disponible.       |
