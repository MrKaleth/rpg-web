# Contratos REST

En desarrollo, Angular usa rutas relativas bajo `/api` y el proxy las reenvía a NestJS. Las consultas de salud y grupo son de solo lectura. Los [combates de entrenamiento](#combates-de-entrenamiento) ya se pueden jugar desde [PowerShell](#jugar-desde-powershell).

## `GET /api/health`

Devuelve **200 OK** cuando la API ejecuta `getEngineInfo()`. Los campos `status` y `engine.name` son cadenas. Esta consulta funciona con independencia de PostgreSQL. Para verificar la conexión a la base de datos usa `npm run db:check`.

```json
{ "status": "ok", "engine": { "name": "@rpg/engine" } }
```

## Campañas y partidas

Estas rutas comparten la [identidad provisional de desarrollo](#acceso-provisional). La cuenta se resuelve en NestJS. Usa rutas sin parámetros de consulta, GET sin cuerpo y POST con `application/json`. Consulta los [ejemplos de creación, respuesta y listado](campaign-runs.md#contrato-rest-y-ejemplos) y los [DTO](../apps/api/src/modules/campaigns/campaign-response.dto.ts).

| Petición                                | Éxito     | Respuesta                                                                                                |
| --------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------- |
| `GET /api/campaigns`                    | 200       | Catálogo de definiciones disponibles para nuevas partidas.                                               |
| `GET /api/campaign-runs`                | 200       | Lista propia en orden `createdAt DESC, campaignRunId DESC`, sin paginación. Devuelve `[]` si está vacía. |
| `POST /api/campaign-runs`               | 201 o 200 | `{ "campaignRunId": "<UUID>" }` y `Location: /api/campaign-runs/<UUID>`.                                 |
| `GET /api/campaign-runs/:campaignRunId` | 200       | Partida propia con la definición exacta fijada al crear y el grupo asociado.                             |

El catálogo incluye `campaignId`, `title`, `description`, `contentVersion`, `rulesetVersion`, `progressionMode`, `initialLevel`, `levelCap`, `maxSuccessions` y `classes`. Cada clase indica `classId`, `name`, `description`, `maxHp`, `attributes` y `resourceLimits`. Consulta las [tres plantillas de La última campanada](campaign-runs.md#catálogo-y-ficha-inicial).

El listado y el detalle se entregan con `Cache-Control: no-store`. Comparten `campaignRunId`, `campaignId`, `title`, `contentVersion`, `status`, `outcome`, `version`, `createdAt`, `updatedAt` y `endedAt`. Las fechas se expresan en ISO 8601 UTC. `status` admite `ACTIVE`, `SUCCESSION_PENDING` y `ENDED`. Solo `ENDED` lleva `outcome` y `endedAt` distintos de `null`.

- El resumen añade `protagonist` con `id`, `name`, `classId` y `level`, o `null` si no hay protagonista vigente.
- El detalle añade `rulesetVersion`, `progressionMode`, `currentProtagonistId` (UUID o `null`) y `party` con `id`, `name` y `characters`. Cada ficha sigue el [formato del grupo](#respuesta-correcta) con `protagonistOrdinal` adicional, entero positivo o `null`. Los protagonistas históricos quedan fuera del grupo actual. La referencia al vigente evita repetir la ficha. El oro del grupo clásico, el usuario y los datos de idempotencia quedan fuera de los DTO.

### Creación y errores

Envía una única cabecera `Idempotency-Key` con un UUID por intención y únicamente estos campos.

```json
{
  "campaignId": "last-bell",
  "contentVersion": "1.0.0",
  "protagonist": { "name": "Lyra", "classId": "cleric" }
}
```

`campaignId` admite de 1 a 100 caracteres ASCII alfanuméricos, guion y guion bajo, con primer carácter alfanumérico. `contentVersion` consta de tres enteros decimales separados por puntos, sin ceros iniciales redundantes y con un máximo total de 30 caracteres. El [nombre normalizado](campaign-runs.md#nombre-y-unicode) admite de 2 a 24 puntos de código. `classId` admite `fighter`, `cleric` y `wizard`.

La primera creación devuelve **201**. Repetir la misma intención confirmada con la misma cuenta devuelve **200** y conserva el ID, la cabecera `Location`, las fechas y la revisión. Para recuperar un resultado incierto conserva clave y cuerpo originales. Una clave distinta permite crear otra partida idéntica. La [resolución de idempotencia](campaign-runs.md#idempotencia-y-transacción-de-creación) precede a la comprobación de las restricciones vigentes.

Los errores usan el formato `{ "code": "CAMPAIGN_RUN_NOT_FOUND" }`.

| HTTP | `code`                                                   | Condición                                                                                                       |
| ---- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 400  | `INVALID_IDEMPOTENCY_KEY`                                | Falta la cabecera, aparece varias veces, contiene una lista o el valor no es un UUID.                           |
| 400  | `INVALID_REQUEST`, `INVALID_CAMPAIGN_RUN_ID`             | Solicitud inválida, incluidas propiedades adicionales, clase ajena al dominio global o UUID de ruta incorrecto. |
| 403  | `DEV_ACCESS_DISABLED`                                    | Identidad de desarrollo deshabilitada.                                                                          |
| 404  | `DEV_USER_NOT_FOUND`, `CAMPAIGN_NOT_FOUND`               | Falta la cuenta configurada o la campaña pedida para una creación nueva.                                        |
| 404  | `CAMPAIGN_RUN_NOT_FOUND`                                 | Partida ajena o inexistente.                                                                                    |
| 409  | `CAMPAIGN_CONTENT_CHANGED`                               | La versión para una creación nueva dejó de estar vigente.                                                       |
| 409  | `IDEMPOTENCY_KEY_REUSED`                                 | La cuenta ya confirmó esa clave con otros datos.                                                                |
| 422  | `CLASS_NOT_AVAILABLE`                                    | Clase reconocida que la definición de campaña excluye.                                                          |
| 500  | `CAMPAIGN_STATE_INCONSISTENT`                            | Incoherencia de la partida propia, su grupo, protagonista o contenido histórico.                                |
| 500  | Errores de progresión del grupo, `INTERNAL_SERVER_ERROR` | Ficha incoherente o fallo interno inesperado.                                                                   |
| 503  | `DATABASE_UNAVAILABLE`                                   | Indisponibilidad temporal de la persistencia.                                                                   |

## `GET /api/party`

La pantalla [Mi grupo](http://localhost:4200/party) consulta el grupo clásico del usuario actual con todos sus personajes activos y en reserva.

Cada respuesta correcta incluye `Cache-Control: no-store`. NestJS lee la party y sus personajes con `RepeatableRead`. El oro y la experiencia son los saldos persistentes actuales.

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
      "progression": {
        "levelCap": 2,
        "isAtLevelCap": false,
        "currentLevelExperience": 0,
        "nextLevelExperience": 300,
        "experienceToNextLevel": 300
      },
      "resourceLimits": {},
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

Todos los campos del [grupo](../apps/api/src/modules/party/dto/party-response.dto.ts) y de cada [personaje](../apps/api/src/modules/party/dto/character-response.dto.ts) están presentes. En la ficha admiten `null` los campos `companionId` y `partySlot`. Dentro de `progression`, `nextLevelExperience` y `experienceToNextLevel` son nulos al alcanzar el límite.

| Objeto            | Campos                         | Tipo y significado                                                                                     |
| ----------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Grupo y personaje | `id`, `name`                   | Cadenas con el UUID y el nombre de cada entidad.                                                       |
| Grupo             | `gold`                         | Entero no negativo con el oro compartido.                                                              |
| Grupo             | `characters`                   | Lista de personajes. Vale `[]` si el grupo está vacío.                                                 |
| Personaje         | `classId`                      | Cadena con el identificador de contenido de la clase.                                                  |
| Personaje         | `companionId`                  | Cadena con el identificador del compañero o `null`. El protagonista siempre tiene `null`.              |
| Personaje         | `isProtagonist`                | Booleano que identifica al protagonista.                                                               |
| Personaje         | `partySlot`                    | Entero desde 0 para un personaje activo o `null` si está en reserva.                                   |
| Personaje         | `level`, `experience`, `maxHp` | Enteros que indican nivel aplicado (1–2), experiencia acumulada (≥ 0) y puntos de golpe máximos (> 0). |
| Personaje         | `attributes`                   | Objeto con los seis atributos del ejemplo, todos enteros positivos.                                    |

El servidor ordena primero a los personajes activos por `partySlot` ascendente. **La posición 0 es activa.** Después aparecen las reservas por `name` ascendente y, en caso de empate, por `id` ascendente.

En [progresión](character-progression.md), `levelCap` indica el tope, `isAtLevelCap` si se ha aplicado y `currentLevelExperience` el inicio del nivel. `nextLevelExperience` expresa el umbral acumulado siguiente y `experienceToNextLevel` la diferencia pendiente. Cero indica una mejora aún sin aplicar. `resourceLimits` contiene capacidades máximas, por ejemplo `{"spell_slot_1":3}` para Lyra de nivel 2. El gasto en curso se consulta en el combate.

### Errores de la consulta de grupo

Un estado imposible produce 500 con `PROGRESSION_STATE_INCONSISTENT`, `UNSUPPORTED_PROGRESSION_CLASS`, `UNSUPPORTED_PROGRESSION_LEVEL` o `PROGRESSION_VALUE_OVERFLOW`. GET no modifica fichas.

El cuerpo de error contiene únicamente el código estable `code`. Angular puede distinguir los dos casos de **404** y mostrar el mensaje correspondiente.

```json
{ "code": "PARTY_NOT_FOUND" }
```

| HTTP | `code`                  | Causa                                                         |
| ---- | ----------------------- | ------------------------------------------------------------- |
| 403  | `DEV_ACCESS_DISABLED`   | El acceso provisional está deshabilitado fuera de desarrollo. |
| 404  | `DEV_USER_NOT_FOUND`    | Falta el usuario de desarrollo configurado.                   |
| 404  | `PARTY_NOT_FOUND`       | El usuario existe y aún carece de grupo clásico.              |
| 500  | `INTERNAL_SERVER_ERROR` | El servidor encontró un error inesperado.                     |
| 503  | `DATABASE_UNAVAILABLE`  | La API detectó que la base de datos no está disponible.       |

## Aventuras

Las aventuras y los combates se limitan al grupo clásico. Una campaña `ACTIVE` es independiente de la actividad de ese grupo. Si solo existen campañas, `GET /api/adventure-runs/active` devuelve 204 y `GET /api/combats/active` devuelve `404 PARTY_NOT_FOUND`. Un identificador de un intento o combate fuera del ámbito clásico recibe el mismo 404 que un identificador ajeno.

Consulta la [tabla REST y los ejemplos de intentos](adventure-flow.md#contrato-http). `GET /api/adventures` ofrece el entrenamiento y la guarida. `GET /api/adventure-runs/active` resuelve el intento actual, incluso si acaba de terminar un encuentro intermedio. `GET /api/adventure-runs/:runId` también recupera resultados. Para comenzar se envía `adventureId` por POST a `/api/adventure-runs`. Para continuar o abandonar se envían `expectedLastCombatId` y `expectedCombatVersion` por POST a `/api/adventure-runs/:runId/continue` o `/api/adventure-runs/:runId/abandon`. Un conflicto de revisión o fase devuelve 409 `ADVENTURE_STATE_CONFLICT`.

El catálogo y cada intento incluyen `rewardPreview` (oro del grupo y XP por personaje o `null`). Los intentos incluyen también `grantedRewards` con `gold`, `experienceGrants` y `grantedAt` o `null` si no hubo concesión. Cada entrada contiene `characterId`, `characterName` y `xp`. El cliente recupera el recibo con GET por ID. Un recibo incoherente produce 500 con `REWARD_STATE_INCONSISTENT` o `INVALID_REWARD_RECEIPT`. Consulta los [ejemplos de recompensas](adventure-rewards.md#lecturas-y-contrato-http).

Ambos inicios, `POST /api/adventure-runs` y `POST /api/combats`, pueden devolver `409 ADVENTURE_STATE_CONFLICT` si cambian los datos del candidato antes de confirmar. Consulta la actividad y espera una nueva decisión explícita.

## Combates de entrenamiento

Estas rutas comparten la identidad provisional de `GET /api/party`. Todos los clientes del mismo servidor de desarrollo pueden tomar decisiones por el mismo grupo. El servidor selecciona usuario, grupo, aventura y actor. Las rutas rechazan parámetros de consulta, cuerpos en los GET y campos adicionales en los POST. Envía los cuerpos como `application/json`.

| Petición                              | Éxito     | Resultado                                                                  |
| ------------------------------------- | --------- | -------------------------------------------------------------------------- |
| `POST /api/combats`                   | 201       | Nuevo entrenamiento, primera decisión o desenlace inmediato.               |
| `GET /api/combats/active`             | 200 o 204 | Combate en curso o respuesta sin cuerpo.                                   |
| `GET /api/combats/:combatId`          | 200       | Combate del usuario, aunque haya terminado.                                |
| `POST /api/combats/:combatId/actions` | 200       | Una decisión y todo el avance automático hasta el siguiente punto estable. |

### Cómo interpretar la respuesta

El [DTO común](../apps/api/src/modules/combat/dto/combat-response.dto.ts) presenta `combatId`, `adventureRunId`, `version`, `status`, `encounter`, `state`, `availableActions` y `events`. También incluye `adventureId`, `adventureName`, `adventureType`, `encounterIndex`, `totalEncounters`, `runPhase` e `isLastCombat`. El estado relacional `ABANDONED` es terminal aunque el snapshot conserve su fase de decisión. Guarda la última respuesta correcta para decidir sobre su versión. Los ejemplos de abajo son **extractos de una misma partida real** con una copia temporal del grupo inicial. Los comandos de PowerShell obtienen sus propios identificadores.

- `state.initiativeOrder` contiene los identificadores locales en orden de turno. `turnIndex` empieza en 0. `activeCombatantId` identifica al personaje que espera una orden y vale `null` al terminar.
- `state.combatants` es un diccionario por identificador local. Cada entrada aporta `id`, `name`, `side`, `source` con tipo y clase o enemigo, `level`, `initiative`, `currentHp`, `maxHp`, `effectiveArmorClass`, `resources` y `effects`. Los caídos permanecen en el orden de iniciativa.
- `availableActions` contiene una opción por selección legal, incluidas las combinaciones de habilidad y objetivo y la intención `END_TURN`. `ability` describe la habilidad para el menú. Envía solo la intención. La lista queda vacía al terminar.
- `events` contiene los [hechos de la operación](combat-engine.md#hechos-del-encuentro) en orden. Los GET devuelven una lista vacía. La [guía de persistencia](combat-persistence.md) explica el estado guardado y las transacciones.

### `POST /api/combats`

Acepta un cuerpo vacío o `{}`. Empieza el encuentro Patrulla de goblins con HP y recursos completos. Un goblin ganó la iniciativa en esta ejecución y dejó a Aldren con 4 de 8 HP. La respuesta 201 ya incluye ese ataque y el turno de Aldren. Se muestran una opción y parte de los eventos.

```json
{
  "combatId": "3df3d39f-0617-4c3e-8157-9633da253244",
  "adventureRunId": "68245cb4-91ee-488f-8ab7-e1a379ead0ff",
  "version": 0,
  "status": "ACTIVE",
  "encounter": {
    "id": "goblin-patrol",
    "name": "Patrulla de goblins"
  },
  "state": {
    "round": 1,
    "phase": "AWAITING_ACTION",
    "turnIndex": 1,
    "activeCombatantId": "p3",
    "initiativeOrder": ["e2", "p3", "p1", "e1", "p2"],
    "outcome": null
  },
  "events": [
    {
      "type": "DAMAGE_DEALT",
      "actorId": "e2",
      "targetId": "p3",
      "abilityId": "bite",
      "damageType": "PIERCING",
      "rolls": [3],
      "modifier": 1,
      "halved": false,
      "amount": 4,
      "remainingHp": 4
    },
    {
      "type": "TURN_ENDED",
      "actorId": "e2",
      "round": 1
    },
    {
      "type": "TURN_STARTED",
      "actorId": "p3",
      "round": 1
    }
  ],
  "availableActions": [
    {
      "type": "USE_ABILITY",
      "abilityId": "fire-bolt",
      "targetIds": ["e2"],
      "ability": {
        "name": "Proyectil ígneo",
        "description": "Lanza una chispa que inflige 1d10 de daño de fuego a un enemigo.",
        "category": "SPELL",
        "targeting": "SINGLE_ENEMY",
        "actionCost": "ACTION",
        "resourceCost": null
      }
    }
  ]
}
```

### `GET /api/combats/active`

Realiza la consulta sin cuerpo. Si el usuario tiene grupo y no hay combate en curso, la respuesta es 204 sin cuerpo. En una reanudación, la respuesta 200 permite reconstruir la pantalla sin volver a tirar dados. Este extracto corresponde a la recuperación después de la primera acción y de reiniciar NestJS.

```json
{
  "combatId": "3df3d39f-0617-4c3e-8157-9633da253244",
  "version": 1,
  "status": "ACTIVE",
  "state": {
    "round": 1,
    "phase": "AWAITING_ACTION",
    "turnIndex": 2,
    "activeCombatantId": "p1",
    "initiativeOrder": ["e2", "p3", "p1", "e1", "p2"],
    "outcome": null
  },
  "events": []
}
```

### `GET /api/combats/:combatId`

Sustituye `:combatId` por el UUID devuelto al crear el combate. Por ejemplo, `GET /api/combats/3df3d39f-0617-4c3e-8157-9633da253244` recuperó este resultado al finalizar. Consultar un combate ajeno o inexistente produce el mismo 404.

```json
{
  "combatId": "3df3d39f-0617-4c3e-8157-9633da253244",
  "version": 2,
  "status": "VICTORY",
  "state": {
    "round": 1,
    "phase": "FINISHED",
    "activeCombatantId": null,
    "outcome": "VICTORY"
  },
  "availableActions": [],
  "events": []
}
```

### `POST /api/combats/:combatId/actions`

`expectedVersion` es un entero entre 0 y 2 147 483 646. Se reserva espacio para incrementar la columna `INTEGER`. Los identificadores internos admiten hasta 100 caracteres alfanuméricos ASCII, guion y guion bajo, con primer carácter alfanumérico. `targetIds` admite hasta 32 entradas en el transporte. El motor exige un único destinatario para las habilidades individuales y `[]` para las colectivas o sobre uno mismo.

Esta primera decisión usó la opción de Proyectil ígneo contra el goblin `e2`. Se envió a `POST /api/combats/3df3d39f-0617-4c3e-8157-9633da253244/actions`.

```json
{
  "expectedVersion": 0,
  "action": {
    "type": "USE_ABILITY",
    "abilityId": "fire-bolt",
    "targetIds": ["e2"]
  }
}
```

La respuesta 200 pasó a la versión 1. El ataque obtuvo 17 contra CA 13. El dado de daño dio 9 y el goblin perdió los 7 HP que tenía. Dario quedó a la espera de una orden.

```json
{
  "version": 1,
  "status": "ACTIVE",
  "state": {
    "round": 1,
    "phase": "AWAITING_ACTION",
    "activeCombatantId": "p1"
  },
  "events": [
    {
      "type": "ABILITY_USED",
      "actorId": "p3",
      "abilityId": "fire-bolt",
      "targetIds": ["e2"]
    },
    {
      "type": "ATTACK_ROLLED",
      "actorId": "p3",
      "targetId": "e2",
      "abilityId": "fire-bolt",
      "roll": 12,
      "modifier": 5,
      "total": 17,
      "armorClass": 13,
      "hit": true,
      "critical": false
    },
    {
      "type": "DAMAGE_DEALT",
      "actorId": "p3",
      "targetId": "e2",
      "abilityId": "fire-bolt",
      "damageType": "FIRE",
      "rolls": [9],
      "modifier": 0,
      "halved": false,
      "amount": 7,
      "remainingHp": 0
    },
    {
      "type": "COMBATANT_DEFEATED",
      "targetId": "e2"
    },
    {
      "type": "TURN_ENDED",
      "actorId": "p3",
      "round": 1
    },
    {
      "type": "TURN_STARTED",
      "actorId": "p1",
      "round": 1
    }
  ]
}
```

Para pasar el turno, la intención mínima sobre esa revisión sería `{ "expectedVersion": 1, "action": { "type": "END_TURN" } }`. El servidor rechaza `actorId`, datos de presentación, tiradas, costes calculados y cambios de estado enviados por el cliente.

### Errores de combate

| HTTP | Códigos                                                                                                                            | Cómo interpretarlos                                                                         |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 400  | `INVALID_REQUEST`, `INVALID_COMBAT_ID`                                                                                             | Corrige los campos, el JSON o el UUID.                                                      |
| 403  | `DEV_ACCESS_DISABLED`                                                                                                              | La API requiere el entorno de desarrollo.                                                   |
| 404  | `DEV_USER_NOT_FOUND`, `PARTY_NOT_FOUND`, `COMBAT_NOT_FOUND`                                                                        | Falta el recurso o el combate queda fuera del usuario actual.                               |
| 409  | `ACTIVE_COMBAT_EXISTS`, `ACTIVE_ADVENTURE_EXISTS`                                                                                  | Consulta el combate o el intento activo.                                                    |
| 422  | `PARTY_NOT_READY`                                                                                                                  | Revisa la composición del grupo.                                                            |
| 409  | `COMBAT_VERSION_CONFLICT`, `COMBAT_ALREADY_FINISHED`                                                                               | Vuelve a leer el combate por ID. Descarta la orden anterior y decide sobre el nuevo estado. |
| 422  | `UNKNOWN_ABILITY`, `ABILITY_NOT_KNOWN`, `INVALID_TARGET`, `INVALID_TARGET_COUNT`, `INSUFFICIENT_ACTIONS`, `INSUFFICIENT_RESOURCES` | La forma es válida pero la intención es ilegal. Consulta las opciones del turno.            |
| 500  | `INVALID_COMBAT_SNAPSHOT`, `UNSUPPORTED_SNAPSHOT_VERSION`, `CONTENT_VERSION_NOT_FOUND`, `CONTENT_NOT_FOUND`                        | Revisa la coherencia de los datos y el catálogo. Se conserva el documento guardado.         |
| 500  | `COMBAT_ENGINE_ERROR`, `INTERNAL_SERVER_ERROR`                                                                                     | El servidor no pudo completar la operación.                                                 |
| 503  | `DATABASE_UNAVAILABLE`                                                                                                             | Comprueba PostgreSQL con `npm run db:check`.                                                |

Si otra petición ha confirmado una acción sobre la misma revisión, se recibe HTTP 409 con `{ "code": "COMBAT_VERSION_CONFLICT" }`. El servidor descarta los eventos de la operación perdedora. Este control impide aplicar dos decisiones a una revisión. No garantiza idempotencia HTTP.

### Jugar desde PowerShell

Arranca `npm run dev` en la raíz y ejecuta estos bloques en otra ventana de PowerShell. El primer bloque recupera la partida si existe y crea un entrenamiento si no hay intento activo. Las acciones modifican el combate de desarrollo.

```powershell
$base = 'http://127.0.0.1:3000/api/combats'
$combat = Invoke-RestMethod -Uri "$base/active"
if (-not $combat) {
    $run = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/adventure-runs/active'
    if ($run) { throw 'Hay un intento activo. Continúa desde /adventures.' }
    $combat = Invoke-RestMethod -Method Post -Uri $base -ContentType 'application/json' -Body '{}'
}
$url = "$base/$($combat.combatId)"
$combat.events | Format-Table type, actorId, targetId, amount
$combat = Invoke-RestMethod -Uri $url
$combat.state.combatants | ConvertTo-Json -Depth 6
$combat.availableActions | Format-Table type, abilityId, targetIds
```

Para ejecutar una habilidad, usa una opción ofrecida. Esta función conserva el array vacío de los ataques colectivos y excluye la descripción de presentación.

```powershell
function Invoke-CombatDecision($Encounter, $Option) {
    $action = @{ type = $Option.type }
    if ($Option.type -eq 'USE_ABILITY') {
        $action.abilityId = $Option.abilityId
        $action.targetIds = @($Option.targetIds)
    }
    $body = @{ expectedVersion = $Encounter.version; action = $action } | ConvertTo-Json -Depth 6
    $endpoint = "$base/$($Encounter.combatId)/actions"
    Invoke-RestMethod -Method Post -Uri $endpoint -ContentType 'application/json' -Body $body
}

$option = $combat.availableActions | Where-Object type -eq 'USE_ABILITY' | Select-Object -First 1
if ($option) {
    $previous = $combat
    $combat = Invoke-CombatDecision $combat $option
    $combat.events | Format-Table type, actorId, targetId, amount, remainingHp
}
```

Para comprobar un conflicto, repite deliberadamente la petición anterior con su versión antigua. El bloque solo debe ejecutarse tras una acción correcta. La recuperación por identificador también funciona si esa acción terminó el combate.

```powershell
if ($option -and $combat.version -gt $previous.version) {
    try {
        Invoke-CombatDecision $previous $option
    } catch {
        if ([int]$_.Exception.Response.StatusCode -ne 409) { throw }
        $_.ErrorDetails.Message
    }
    $combat = Invoke-RestMethod -Uri $url
}
```

Para pasar un turno y continuar con otra decisión, vuelve a consultar el menú que entrega cada respuesta. Puedes repetir las últimas líneas hasta que `status` sea `VICTORY` o `DEFEAT`.

```powershell
if ($combat.status -eq 'ACTIVE') {
    $combat = Invoke-CombatDecision $combat @{ type = 'END_TURN' }
}
$combat.availableActions | Format-Table type, abilityId, targetIds
if ($combat.status -eq 'ACTIVE') {
    $option = $combat.availableActions | Where-Object type -eq 'USE_ABILITY' | Select-Object -First 1
    $combat = Invoke-CombatDecision $combat $option
}
$combat | Select-Object combatId, status, version
```

Tras un reinicio, conserva `$url` para consultar ese combate concreto o ejecuta de nuevo `Invoke-RestMethod -Uri "$base/active"`. Cuando termine el entrenamiento se podrá iniciar otro con el primer bloque.
