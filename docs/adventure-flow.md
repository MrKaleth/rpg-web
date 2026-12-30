# Hito 7A · Aventuras lineales

El jugador elige una aventura, resuelve cada combate y decide cuándo continuar. Puede regresar al grupo sin abandonar el intento. Los HP actuales y los recursos gastados pertenecen al intento. Desde 7B la victoria final de una guarida nueva concede [oro y experiencia](adventure-rewards.md). Desde 7C esa misma transacción aplica la [subida de nivel](character-progression.md) al llegar a 300 XP. Los atributos permanecen intactos. Una aventura abierta conserva su nivel, máximos y consumo originales incluso si se regulariza la ficha entre encuentros. Al empezar, los dos accesos comprueban de nuevo el grupo después del bloqueo. Un candidato obsoleto devuelve `409 ADVENTURE_STATE_CONFLICT`.

## Definición, intento y encuentro

Desde [C1](campaign-runs.md) una cuenta puede tener varias partidas de campaña. Cada `AdventureRun` de este flujo sigue vinculado exclusivamente al grupo clásico. El inicio, la actividad, el detalle, las decisiones, la continuación y el abandono comprueban el dueño y `party.campaignRunId === null`. Abrir una campaña en otra pestaña conserva el intento clásico.

```mermaid
erDiagram
    PARTY ||--o{ CHARACTER : incluye
    PARTY ||--o{ ADVENTURE_RUN : inicia
    ADVENTURE_RUN ||--|{ COMBAT : ordena
    ADVENTURE_RUN {
        uuid id PK
        uuid party_id FK
        string adventure_id
        string content_version
        string status
        timestamp started_at
        timestamp finished_at
    }
    COMBAT {
        uuid id PK
        uuid adventure_run_id FK
        string encounter_id
        int encounter_index
        string status
        int version
        jsonb snapshot
    }
```

El [catálogo](../apps/api/src/modules/content/training.ts) contiene definiciones estáticas de aventura y sus encuentros en orden. `ContentService` valida y congela estas estructuras al arrancar. Para crear se elige la versión ofrecida. Para recuperar se exige la pareja exacta de identificador y versión almacenada. Si falta, la API devuelve un error interno y preserva la partida.

| Aventura                                     | Versión | Índice 0                              | Índice 1                               |
| -------------------------------------------- | ------- | ------------------------------------- | -------------------------------------- |
| Campo de entrenamiento (`training-ground`)   | 1.0.0   | Patrulla de goblins (`goblin-patrol`) | —                                      |
| La guarida de los goblins (`goblin-hideout`) | 1.1.0   | La misma patrulla                     | El jefe de la guarida (`goblin-chief`) |

La versión 1.0.0 de la guarida sigue disponible para consultar y continuar los intentos históricos sin recompensa. Cada `AdventureRun` materializa un intento. Cada `Combat` pertenece a un índice único dentro del intento y comienza con revisión 0. La [migración](../apps/api/prisma/migrations/20261229175913_add_abandoned_combat_status/migration.sql) ejecuta únicamente `ALTER TYPE "combat_status" ADD VALUE 'ABANDONED'`. El estado de aventuras ya admitía ese valor. Se conservan las restricciones de la [migración inicial](database.md#sql-manual) y la estructura del snapshot en versión 1.

## Grupo y desgaste

El primer combate fija los personajes activos de la party ordenados por slot. El JSONB conserva el UUID `source.characterId`, la clase y las estadísticas base. El ID local (por ejemplo `p1`) enlaza los participantes y los eventos dentro del combate. La iniciativa puede variar entre encuentros sin alterar la identidad. No se necesita una columna extra para guardar la composición ni modificar entrenamientos históricos.

[`transitionParty`](combat-engine.md#transición-entre-encuentros) valida una victoria y devuelve entradas independientes. Conserva los HP positivos, las capacidades y el saldo exacto de cada recurso. Quien terminó a 0 HP entra al siguiente combate con 1 HP. La pantalla intermedia mantiene los HP finales y presenta la previsión devuelta por el servidor. El GET conserva intacto el estado anterior.

La continuación combina el grupo con enemigos nuevos y ejecuta `createCombat` y `advanceCombat`. Se reinician efectos, economía, ronda y turno y se vuelve a tirar iniciativa. Si un enemigo actúa primero puede derribar al personaje recién recuperado antes del primer snapshot estable. Un nuevo intento parte de las fichas permanentes y las capacidades completas del catálogo.

## Balance provisional

La patrulla consta de dos goblins de 7 HP y CA 13. El segundo encuentro enfrenta a un goblin y a un jefe de nivel 1 con 14 HP, CA 14 y atributos 14/14/10/10/8/8 en orden FUE, DES, CON, INT, SAB y CAR. Usa la IA habitual y Mordisco con +4 al ataque y daño 1d6 + 2.

En una simulación independiente de Vitest se usaron las fichas del seed, las opciones legales del motor y 300 secuencias por escenario. Lyra curaba al aliado elegible de menos HP si estaba a media vida o menos y había recursos. Aldren usaba Explosión arcana contra dos rivales si tenía espacios. Para los ataques individuales se priorizaba al rival con menos HP, con desempate por orden del menú. Se empleó xorshift32 (13, 17, 5) con semilla `(0x71a1 + i * 0x9e3779b9) mod 2^32`, desde i = 0 hasta 299.

| HP al entrar (Dario, Lyra, Aldren) | Espacios (Lyra, Aldren) | Victorias ante el jefe |
| ---------------------------------- | ----------------------- | ---------------------: |
| 12, 10, 8                          | 2, 2                    |                295/300 |
| 8, 7, 5                            | 1, 1                    |                257/300 |
| 6, 7, 1                            | 1, 0                    |                231/300 |
| 3, 2, 1                            | 0, 0                    |                156/300 |

En 300 intentos completos, 299 superaron la patrulla y 289 terminaron en victoria. Con un jefe de 12 HP, CA 14 y FUE 12 se completaron 297. Son observaciones de una estrategia concreta y sirven para revisar la dificultad en futuras partidas.

## Estados y coherencia

`runPhase` es una proyección del servidor. Se obtiene del intento, de su definición y del historial ordenado de combates. Las fechas de cierre solo existen para intentos terminales. Los índices empiezan en cero, son consecutivos y todo encuentro anterior al último debe ser una victoria.

```mermaid
stateDiagram-v2
    [*] --> IN_COMBAT : Iniciar
    [*] --> FAILED : Derrota en la apertura
    IN_COMBAT --> BETWEEN_ENCOUNTERS : Victoria intermedia
    BETWEEN_ENCOUNTERS --> IN_COMBAT : Continuar
    BETWEEN_ENCOUNTERS --> FAILED : Derrota en la nueva apertura
    IN_COMBAT --> COMPLETED : Victoria final
    IN_COMBAT --> FAILED : Derrota
    IN_COMBAT --> ABANDONED : Abandonar
    BETWEEN_ENCOUNTERS --> ABANDONED : Abandonar
    COMPLETED --> [*]
    FAILED --> [*]
    ABANDONED --> [*]
```

| Fase               | Intento   | Último combate     | Fase y resultado del snapshot | Operaciones            |
| ------------------ | --------- | ------------------ | ----------------------------- | ---------------------- |
| IN_COMBAT          | ACTIVE    | ACTIVE             | AWAITING_ACTION, null         | RESUME_COMBAT, ABANDON |
| BETWEEN_ENCOUNTERS | ACTIVE    | VICTORY intermedia | FINISHED, VICTORY             | CONTINUE, ABANDON      |
| COMPLETED          | COMPLETED | VICTORY final      | FINISHED, VICTORY             | VIEW_RESULT            |
| FAILED             | FAILED    | DEFEAT             | FINISHED, DEFEAT              | VIEW_RESULT            |
| ABANDONED          | ABANDONED | ABANDONED          | AWAITING_ACTION, null         | VIEW_RESULT            |
| ABANDONED          | ABANDONED | VICTORY intermedia | FINISHED, VICTORY             | VIEW_RESULT            |

Entre encuentros hay un intento activo y cero combates activos. El último combate es la fuente de los HP y recursos. No hay un registro vacío que represente el siguiente encuentro. Al abandonar durante el combate, incluso en entrenamiento, solo cambian su estado y su revisión (+1), además del cierre del intento. El snapshot se conserva y el menú queda vacío. Entre encuentros solo cambia el intento. Una segunda retirada da conflicto.

Los GET validan cada JSONB y sus referencias, participantes, pertenencia al grupo y coherencia entre filas. Los registros ajenos e inexistentes comparten el mismo 404. Una incoherencia interna interrumpe la operación sin reparar ni descartar la partida.

## Transacciones y conflictos

[CombatService](../apps/api/src/modules/combat/combat.service.ts) comparte el inicio con [AdventuresService](../apps/api/src/modules/adventures/adventures.service.ts). Los repositorios de combate y aventura comparten las [operaciones transaccionales](../apps/api/src/modules/adventures/run-persistence.ts).

1. El servidor resuelve el usuario de desarrollo. Reúne las filas de su grupo clásico en una vista coherente con `RepeatableRead`. Calcula la transición del motor y valida el resultado antes de bloquear.
2. Al crear, todavía no hay fila de intento que bloquear. La transacción `ReadCommitted` bloquea la fila de la party propia y vuelve a contar sus intentos. Si el total difiere del observado en la lectura preliminar, otro inicio ya se confirmó y se devuelve 409. Esto cubre la derrota automática, que puede liberar el índice parcial de intento activo antes de despertar al segundo escritor. El inicio válido inserta juntos el intento activo y el combate y, si procede, cierra el intento en la misma transacción.
3. Si la acción o continuación puede conceder una recompensa, se bloquea primero la party clásica propia. En toda acción, continuación o abandono se bloquea la fila del intento propio mediante `SELECT … FOR UPDATE OF r` parametrizado. El `JOIN` vuelve a exigir propietario y `campaign_run_id IS NULL` sin bloquear el grupo para turnos ordinarios. Tras esperar se relee el historial en otra sentencia de la misma transacción. Se comprueban estado activo, último ID, índice, estado de combate y revisión. Así se detecta una continuación incluso cuando la victoria anterior sigue en la misma versión.
4. Se inserta el siguiente combate o se actualiza condicionalmente el combate activo. Al cerrar el intento se comprueba de nuevo que siga activo y pertenezca al usuario. Una actualización que no afecta exactamente a una fila revierte todas las escrituras. La API solo entrega los eventos al confirmar.
5. La petición perdedora recibe 409. Para decidir otra vez hace falta leer el estado actual. No se repiten decisiones ni tiradas automáticamente.

```mermaid
sequenceDiagram
    participant A as Continuar
    participant DB as PostgreSQL
    participant B as Abandonar
    A->>DB: Bloquear intento
    B->>DB: Solicitar el mismo bloqueo
    A->>DB: Validar victoria e insertar índice 1
    A->>DB: COMMIT
    DB-->>B: Bloqueo disponible
    B->>DB: Releer último encuentro
    DB-->>B: Otro ID
    B->>DB: ROLLBACK
    Note over B: 409 y GET del intento
```

La prueba con PrismaPg 7.10 observó `P2002` con `meta.modelName` y `meta.driverAdapterError.cause` de tipo `UniqueConstraintViolation`, `originalCode = "23505"` y `constraint.index`. El [clasificador](../apps/api/src/modules/adventures/run-errors.ts) comprueba modelo, operación e índice, y admite también SQLSTATE 23505 nativo con la restricción concreta.

| Índice                                         | Contexto               |
| ---------------------------------------------- | ---------------------- |
| `adventure_runs_one_active_per_party`          | Creación de intento    |
| `combats_one_active_per_adventure`             | Inserción al continuar |
| `combats_adventure_run_id_encounter_index_key` | Inserción al continuar |

Una violación ajena a esos casos conserva su tratamiento de error interno. Los abortos temporales por serialización o bloqueo mutuo (P2034, 40001, 40P01) se traducen en 503.

## Contrato HTTP

Todas las rutas llevan el prefijo `/api`. Las escrituras reciben objetos JSON estrictos. El [contrato de aventuras](../apps/api/src/modules/adventures/dto/adventure-response.dto.ts) y el [contrato de combate](../apps/api/src/modules/combat/dto/combat-response.dto.ts) omiten las definiciones internas. El UUID persistente del personaje se expone en cada entrada del recibo de aventura. El combate mantiene los ID locales.

El servidor rechaza la selección de otro grupo mediante propiedades adicionales del cuerpo. Un intento narrativo sintético devuelve `404 ADVENTURE_RUN_NOT_FOUND` antes de comparar versiones. Sin actividad clásica, `GET /api/adventure-runs/active` devuelve 204, incluso si solo existen campañas.

| Método | Ruta                              | Respuesta satisfactoria                                    |
| ------ | --------------------------------- | ---------------------------------------------------------- |
| GET    | `/adventures`                     | 200 con la lista pública de aventuras                      |
| POST   | `/adventure-runs`                 | 201 con `{ run, combat }`                                  |
| GET    | `/adventure-runs/active`          | 200 con el intento activo o 204 sin cuerpo                 |
| GET    | `/adventure-runs/:runId`          | 200 con el intento propio, también tras terminar           |
| POST   | `/adventure-runs/:runId/continue` | 201 con `{ run, combat }`                                  |
| POST   | `/adventure-runs/:runId/abandon`  | 200 con el intento abandonado                              |
| POST   | `/combats`                        | 201 con el entrenamiento creado mediante `{}`              |
| GET    | `/combats/active`                 | 200 con el combate activo o 204 sin cuerpo                 |
| GET    | `/combats/:combatId`              | 200 con el encuentro actual o histórico                    |
| POST   | `/combats/:combatId/actions`      | 200 con el combate confirmado y los eventos de la decisión |

Ejemplo de creación mediante `POST /api/adventure-runs`

```json
{ "adventureId": "goblin-hideout" }
```

Extracto de una respuesta 201 con identificadores de ejemplo

```json
{
  "run": {
    "id": "a66c9b0c-cb34-4d60-a8f2-4c358209529a",
    "contentVersion": "1.1.0",
    "rewardPreview": { "gold": 25, "xpPerCharacter": 100 },
    "grantedRewards": null,
    "runPhase": "IN_COMBAT",
    "operations": ["RESUME_COMBAT", "ABANDON"]
  },
  "combat": {
    "combatId": "05a3c987-e458-4a36-8232-343dbb9c9b80",
    "adventureRunId": "a66c9b0c-cb34-4d60-a8f2-4c358209529a",
    "version": 0,
    "encounterIndex": 0,
    "isLastCombat": true,
    "events": [
      { "type": "INITIATIVE_ROLLED", "actorId": "p1", "roll": 12, "modifier": 1, "total": 13 }
    ]
  }
}
```

Tras la primera victoria, el GET del intento podría devolver este extracto

```json
{
  "id": "a66c9b0c-cb34-4d60-a8f2-4c358209529a",
  "status": "ACTIVE",
  "runPhase": "BETWEEN_ENCOUNTERS",
  "completedEncounters": 1,
  "totalEncounters": 2,
  "activeCombatId": null,
  "lastCombat": {
    "id": "05a3c987-e458-4a36-8232-343dbb9c9b80",
    "status": "VICTORY",
    "version": 6,
    "encounterIndex": 0,
    "encounterId": "goblin-patrol",
    "name": "Patrulla de goblins"
  },
  "nextEncounter": { "id": "goblin-chief", "name": "El jefe de la guarida" },
  "party": [
    {
      "id": "p3",
      "name": "Aldren",
      "classId": "wizard",
      "currentHp": 0,
      "maxHp": 8,
      "nextHp": 1,
      "resources": { "spell_slot_1": { "current": 0, "max": 2 } }
    }
  ],
  "operations": ["CONTINUE", "ABANDON"]
}
```

Para continuar o abandonar se envían los datos de `lastCombat` a una sola de las dos rutas

```json
{ "expectedLastCombatId": "05a3c987-e458-4a36-8232-343dbb9c9b80", "expectedCombatVersion": 6 }
```

Tras continuar, el índice 1 comienza en versión 0. Consultar el índice 0 devuelve su victoria y versión originales, `isLastCombat: false`, la fase actual del intento y `events: []`. Si se abandona en su lugar, el intento queda en `ABANDONED` con `operations: ["VIEW_RESULT"]`.

## Interfaz y recuperación

`/party` permite ir al [catálogo](../apps/web/src/app/features/adventures/). `AdventureApiService` gestiona HTTP y `AdventureStore` pertenece a la página. La URL `/adventures` resuelve el intento activo o muestra el catálogo si recibe 204. La página ofrece reanudar, continuar, abandonar o consultar el resultado según las operaciones recibidas. El usuario puede volver al grupo sin escribir. `/adventures?run=…` abre el intento concreto.

La navegación tras crear o continuar lleva el DTO confirmado en `NavigationExtras.info`. La página de combate captura `Router.currentNavigation()?.extras.info` de forma síncrona durante la activación de la ruta diferida. El [adaptador de navegación](../apps/web/src/app/features/adventures/encounter-navigation.ts) consume el valor una vez, comprueba los identificadores y estructura y entrega el combate al flujo normal de reproducción. Durante la animación se mantienen ocultos el resultado y sus acciones finales.

Sin transferencia válida, el acceso directo, el historial y F5 usan GET por ID. No se reproducen eventos antiguos. Al resolver una identidad se reemplaza la entrada de historial sin repetir el GET. Un cambio de ID invalida las operaciones de la vista anterior. Los estados persistidos sobreviven al cierre del navegador y al reinicio de NestJS. El registro narrativo se limita a la sesión de la página.

| Incidencia                                            | Recuperación                                                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 400, 404                                              | Corregir el enlace o regresar. No revelar la existencia de recursos ajenos.                                                          |
| 409 ACTIVE_ADVENTURE_EXISTS o ACTIVE_COMBAT_EXISTS    | Consultar el intento o el combate activo según corresponda. Si no hay combate, consultar la aventura antes de ofrecer entrenamiento. |
| 409 ADVENTURE_STATE_CONFLICT                          | Leer de nuevo el intento por su UUID.                                                                                                |
| 409 COMBAT_VERSION_CONFLICT o COMBAT_ALREADY_FINISHED | Leer el combate concreto.                                                                                                            |
| 422                                                   | Revisar el grupo o elegir otra decisión legal.                                                                                       |
| Error de red, 500 o 503 al escribir                   | La operación podría haberse confirmado. Recuperar por GET el recurso conocido o el activo si falta el ID de creación.                |

Ni el servidor ni el navegador reenvían el POST por su cuenta. Si la lectura tampoco funciona, el jugador puede volver a consultar. Tras perder la respuesta de creación se puede recuperar un intento activo. Si hubiera terminado antes de obtener su identificador, no existe una consulta del último resultado global.

## Verificación y límites

- Ejecutar desde la raíz `npm run test:engine`, `npm test -w @rpg/api` y `npm test -w @rpg/web`. Estas suites usan datos controlados. La prueba de Router utiliza la configuración real de rutas diferidas.
- En PostgreSQL local aislado aplicar `npm run db:migrate:deploy`, revisar `npm run db:migrate:status` y `npm run db:migrate:diff`, y ejecutar `npm run test:db`. Las [pruebas de aventura](../apps/api/test/adventure.db-spec.ts) incluyen conexiones independientes, carreras sincronizadas, comprobaciones tras el commit y reversión de fallos.
- Para reproducir la prueba manual, usar la API compilada con `npm run start:api` y en otra terminal `npm run dev:web` tras `npm run build`. Mantener la misma base y usuario de prueba. Consultar salud directa y por proxy. Superar la patrulla, anotar el último ID, versión, recursos y HP, cerrar Chrome y reiniciar solo NestJS. Volver a abrir `/adventures`, comparar la situación y continuar. En la red debe verse un POST de continuación sin GET inmediato del combate. Comprobar el resultado por ID y las dos formas de abandono.
- El usuario de desarrollo sigue siendo provisional. La actualización entre pestañas ocurre al consultar o al resolver un conflicto. No hay historial navegable de todos los intentos.

La transición final recompensable a `COMPLETED` confirma la concesión única dentro de la misma transacción. Consulta las [pruebas de concurrencia y rollback](adventure-rewards.md#verificación-y-protección-de-datos).
