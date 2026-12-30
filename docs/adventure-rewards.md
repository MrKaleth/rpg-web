# Hito 7B · Recompensas persistentes

Al completar una aventura elegible, el grupo recibe oro y cada participante recibe la cantidad completa de experiencia. La concesión es automática y pertenece al cierre del intento. Recargar, consultar un resultado, abandonar o ganar un encuentro intermedio nunca cambia los saldos.

## Catálogo y elegibilidad

Estas recompensas pertenecen al modo clásico. Una [partida de campaña](campaign-runs.md) mantiene su grupo y sus fichas independientes. Durante C1 el grupo narrativo conserva `gold = 0` y queda fuera de las concesiones de oro y XP de la guarida.

[ContentService](../apps/api/src/modules/content/content.service.ts) distingue la lista vigente del archivo histórico. Al arrancar valida definiciones y referencias, rechaza pares de ID y versión repetidos, exige un solo contenido vigente por aventura y congela ambas listas. El catálogo público ofrece dos opciones.

| Definición                | Versión | Disponible para iniciar | Oro del grupo | XP por personaje |
| ------------------------- | ------- | ----------------------- | ------------: | ---------------: |
| Campo de entrenamiento    | 1.0.0   | Sí                      |             0 |                0 |
| La guarida de los goblins | 1.0.0   | Histórica               |             0 |                0 |
| La guarida de los goblins | 1.1.0   | Sí                      |            25 |              100 |

Se guarda la versión al crear. Las lecturas y continuaciones exigen esa definición exacta, incluso en partidas que estaban activas antes de la migración. Si falta, se interrumpe la operación. La versión 1.1.0 comparte enemigos, habilidades, encuentros y reglas con la anterior. Solo cambia la recompensa.

Una definición sin recompensa lleva `rewards: null`. Si la declara, ambos importes son enteros entre 0 y 2 147 483 647 y alguno debe ser positivo. Solo la victoria final de una aventura que declara recompensa genera un recibo. Los participantes caídos cuentan. Los enemigos y los personajes de reserva que no participaron quedan excluidos. La XP se acumula también por encima de 300. Desde [7C](character-progression.md), los 300 XP habilitan el nivel 2. Solo la primera subida aumenta los HP máximos. Los atributos permanecen intactos.

## Persistencia

```mermaid
erDiagram
    USERS ||--o{ PARTIES : posee
    PARTIES ||--o{ CHARACTERS : incluye
    PARTIES ||--o{ ADVENTURE_RUNS : inicia
    ADVENTURE_RUNS ||--|{ COMBATS : contiene
    ADVENTURE_RUNS ||--o| ADVENTURE_REWARDS : genera
    PARTIES {
        uuid id PK
        int gold
        uuid campaign_run_id FK
    }
    CHARACTERS {
        uuid id PK
        uuid party_id FK
        int experience
    }
    ADVENTURE_REWARDS {
        uuid adventure_run_id PK, FK
        int gold
        jsonb experience_grants
        timestamptz granted_at
    }
```

La [migración](../apps/api/prisma/migrations/20261229190749_add_adventure_rewards/migration.sql) añade únicamente `adventure_rewards`. La PK de UUID es también la FK con `ON DELETE RESTRICT` hacia `adventure_runs.id`. Impide duplicar un recibo o borrar el intento que lo origina. Las cuatro columnas son obligatorias. PostgreSQL fija `granted_at` mediante `CURRENT_TIMESTAMP` con precisión de milisegundos. Las conexiones de la API piden UTC a PostgreSQL para conservar el instante exacto al normalizar `timestamptz` en PrismaPg. La integración contrasta el ISO del recibo con los milisegundos desde el origen Unix leídos en SQL. La migración conserva los saldos, los snapshots y los índices anteriores. No otorga recompensas retroactivas.

Los dos CHECK manuales exigen `gold >= 0` y `jsonb_typeof(experience_grants) = 'object'`. El [contrato Zod](../apps/api/src/modules/rewards/reward-plan.ts) valida el documento completo.

```json
{
  "schemaVersion": 1,
  "entries": [
    { "characterId": "d7342c9b-a945-4ae3-9adb-0d3316ed2adb", "characterName": "Aria", "xp": 100 },
    { "characterId": "16e866b7-435a-464a-8ab1-62568856d892", "characterName": "Nilo", "xp": 100 }
  ]
}
```

Cada entrada conserva el nombre histórico del snapshot. La lista sigue el orden estable del grupo inicial y contiene al menos un UUID válido, sin duplicados. El límite estructural de 32 768 corresponde al dominio de `party_slot` (SMALLINT no negativo, único por grupo). El control semántico exige exactamente los participantes del intento. Los objetos son estrictos, con nombres no vacíos que caben en la columna de 50 caracteres. Las cantidades registran incrementos, independientes del saldo posterior.

## Cierre transaccional

[encounterResult](../apps/api/src/modules/adventures/adventure-state.ts) evalúa el resultado del motor con la posición y el total de encuentros de la versión guardada. La creación, la continuación y una decisión del jugador comparten la misma política, incluso si una apertura ya resuelve la batalla. NestJS verifica propiedad, snapshots y referencias antes de simular. Los dados y el avance automático se resuelven fuera de la transacción. Solo una victoria final con recompensa produce un plan preliminar.

```mermaid
flowchart TD
    A["Lectura propia y simulación"] --> B["Resultado candidato y estrategia de bloqueo"]
    B --> C["Transacción ReadCommitted"]
    C --> D["Bloquear y comprobar revisión, propiedad y contenido"]
    D --> E["Insertar o actualizar combate"]
    E --> F["finishEncounter actualiza el intento si procede"]
    F --> G{"¿Hay plan validado?"}
    G -->|Sí| H["Bloquear destinatarios y comprobar P = G = C"]
    H --> I["Insertar recibo, incrementar oro y XP y aplicar mejoras pendientes"]
    I --> J["Releer y validar el resultado concedido"]
    J --> K["Commit"]
    G -->|No| K
    K --> L["Respuesta y eventos efímeros"]
    C -. "Cualquier fallo" .-> M["Rollback sin eventos"]
```

[finishEncounter](../apps/api/src/modules/adventures/run-persistence.ts) reúne las rutas de escritura. El plan, el estado del combate y el del intento se vuelven a contrastar con la definición exacta. La revisión se compara antes de la escritura condicional, que exige un único combate activo de esa versión. La creación inserta la revisión cero. El cierre exige una fila activa sin fecha de fin. [grantReward](../apps/api/src/modules/rewards/reward.repository.ts) usa el mismo cliente transaccional. Antes de calcular saldos comprueba que el intento `COMPLETED` pertenece al grupo clásico del usuario. La condición se repite al actualizar y releer el oro. Las operaciones de ficha comprueban grupo, propietario, ámbito clásico y ordinal nulo. Incluso una invocación interna con un intento narrativo y un UUID de grupo clásico se rechaza dentro de la transacción.

### Destinatarios

- **P** contiene los UUID de `source.characterId` de los jugadores del primer snapshot validado. Se comprueba que no haya repeticiones y que la composición coincida en todos los encuentros. En una aventura de un solo encuentro se verifica el estado previo antes de sobrescribirlo. En una victoria al crear se utiliza el snapshot inicial.
- **G** contiene los UUID de las entradas validadas por Zod. Se compara el documento íntegro con el plan del grupo original, incluidos nombres, orden e importes de la versión correspondiente.
- **C** contiene las filas persistentes solicitadas por esos UUID y filtradas por la party bloqueada. Se ordenan por UUID y se comprueba cada identidad y la cardinalidad contra la lista de concesiones sin duplicados.

La igualdad `P = G = C` excluye omisiones, sustituciones, reservas ajenas al intento y personajes de otro grupo. Los identificadores locales del combate sirven para estabilizar el orden de presentación. La identidad económica procede del UUID persistente. El historial cerrado se contrasta con sus snapshots y no exige conservar los slots actuales ni los nombres actuales.

### Bloqueos y concurrencia

```mermaid
flowchart LR
    P["Party propia"] --> R["AdventureRun"]
    R --> B["Combat"]
    B --> H["Characters por UUID ascendente"]
```

Es un orden relativo. Solo el inicio y una victoria con recompensa bloquean primero la fila de grupo. El inicio conserva la comprobación del contador de intentos tras esperar, incluso ante derrotas automáticas. Los índices parciales de 7A mantienen la exclusividad. En las operaciones sobre intentos existentes el join de propiedad usa `FOR UPDATE OF r` y la relectura posterior ve el último commit. Los turnos ordinarios, derrotas, victorias intermedias, victorias sin premio y abandonos omiten los bloqueos económicos. Una continuación ordinaria inserta el encuentro después de bloquear el intento. Solo el reparto usa `ORDER BY id ASC FOR UPDATE` sobre personajes. Las consultas son parametrizadas.

```mermaid
sequenceDiagram
    participant A as Decisión A
    participant DB as PostgreSQL
    participant B as Decisión B
    A->>DB: Bloquear grupo y aventura
    B->>DB: Esperar por el mismo grupo
    A->>DB: Cerrar, insertar recibo, incrementar y confirmar
    DB-->>A: Victoria confirmada
    DB-->>B: Grupo disponible
    B->>DB: Bloquear intento y releer revisión
    DB-->>B: Ya completado
    Note over B: 409 sin eventos ni incrementos
```

Los incrementos usan `updateMany` con `increment`, filtro de propiedad y saldo previo menor o igual a `2147483647 - importe`. La escritura de XP incluye nivel y HP máximos solo al subir. Se exige una fila por actualización y se releen los saldos y máximos antes del commit. No hay saturación. Los errores se propagan para revertir combate, versión, snapshot, cierre, recibo y saldos antes de responder. Los eventos calculados se descartan.

Una petición obsoleta obtiene 409. La última barrera es un INSERT normal y la PK compartida. En PrismaPg se reconoce `P2002` únicamente con `meta.modelName = AdventureReward` y `meta.driverAdapterError.cause` con `kind = UniqueConstraintViolation`, `originalCode = 23505` e índice `constraint.index = adventure_rewards_pkey`. Esta colisión inesperada produce 500 tras el rollback. Los índices de exclusividad de 7A conservan sus propios conflictos. La garantía cubre una concesión por intento. Otro intento elegible concede de nuevo. La idempotencia de [creación de campañas](campaign-runs.md#idempotencia-y-transacción-de-creación) se limita a ese POST. El combate mantiene el control de revisión y nunca reenvía decisiones con revisiones nuevas.

## Lecturas y contrato HTTP

El servidor comprueba la propiedad antes de exponer el intento. Las lecturas relacionadas usan `RepeatableRead`. El recibo se consulta en serie con el historial dentro de la misma transacción para evitar consultas paralelas en una conexión de PrismaPg. [readReceipt](../apps/api/src/modules/rewards/reward.service.ts) comprueba elegibilidad, presencia, estructura e importes y proyecta solo los datos persistidos, sin la versión del JSONB. Un documento inválido produce `INVALID_REWARD_RECEIPT`. Un recibo ausente, inesperado o incompatible produce `REWARD_STATE_INCONSISTENT`. Ambos son errores 500 con diagnóstico interno. Ninguna lectura repara datos.

| Método y ruta bajo `/api`                                      | Respuesta                                           |
| -------------------------------------------------------------- | --------------------------------------------------- |
| GET `/adventures`                                              | Catálogo vigente con `rewardPreview` por definición |
| POST `/adventure-runs` y POST `/adventure-runs/:id/continue`   | 201 con `run` y `combat`                            |
| GET `/adventure-runs/active`                                   | Intento activo o 204 sin cuerpo                     |
| GET `/adventure-runs/:id` y POST `/adventure-runs/:id/abandon` | Intento con previsión histórica y recibo o `null`   |
| POST `/combats/:id/actions`                                    | Combate y eventos de la decisión confirmada         |
| GET `/party`                                                   | Saldos actuales de las tablas de grupo y personajes |

Ejemplos abreviados con identificadores de muestra. El cliente solo indica la aventura. La versión y los importes los determina el servidor.

```http
POST /api/adventure-runs HTTP/1.1
Content-Type: application/json

{"adventureId":"goblin-hideout"}
```

La previsión en `run` es `{"gold":25,"xpPerCharacter":100}` y `grantedRewards` empieza en `null`. Tras la victoria final, este fragmento ilustra el resultado de `GET /api/adventure-runs/0f818807-c565-4ab8-82b9-873f4a66c106` para dos participantes.

```json
{
  "contentVersion": "1.1.0",
  "runPhase": "COMPLETED",
  "rewardPreview": { "gold": 25, "xpPerCharacter": 100 },
  "grantedRewards": {
    "gold": 25,
    "experienceGrants": [
      { "characterId": "d7342c9b-a945-4ae3-9adb-0d3316ed2adb", "characterName": "Aria", "xp": 100 },
      { "characterId": "16e866b7-435a-464a-8ab1-62568856d892", "characterName": "Nilo", "xp": 100 }
    ],
    "grantedAt": "2026-12-29T12:15:00.000Z"
  }
}
```

En entrenamiento y guarida histórica ambos campos son nulos. En derrotas y abandonos la previsión original se conserva y el recibo es nulo. Las entradas estrictas rechazan datos económicos del cliente con 400. Se mantienen los errores de acceso (403), ausencia o propiedad ajena (404), conflicto (409), decisión ilegal (422) e indisponibilidad de persistencia (503).

## Angular y recuperación

El catálogo muestra la previsión recibida del servidor y el entrenamiento se identifica como práctica sin recompensa. Entre encuentros sigue visible el desgaste. Una previsión en esa pantalla queda pendiente de completar la aventura. `AdventureResult` muestra el reparto con los nombres y los importes del recibo. Las derrotas, abandonos y victorias sin recibo conservan su resultado sin panel económico.

```mermaid
flowchart LR
    C["Combate confirmado"] --> P["Terminar u omitir reproducción"]
    P --> R["Ver resultado de aventura"]
    R --> I["GET por ID del intento"]
    I --> V["Resultado y recibo si existe"]
    V --> A["Volver al catálogo"]
    V --> G["Volver al grupo"]
    G --> S["GET /api/party"]
    S --> T["Oro y XP acumulados"]
```

La ruta `/adventures?run=…` recupera también el resultado tras F5. El cliente valida la forma de los campos económicos y deja la elegibilidad en manos de NestJS. Un recibo inválido muestra el error y permite repetir la consulta por ID. Los eventos de una apertura siguen llegando mediante `NavigationExtras.info`. La interfaz de combate espera al final de la reproducción o a la omisión para ofrecer el resultado.

```mermaid
sequenceDiagram
    participant UI as Angular
    participant API as NestJS
    participant DB as PostgreSQL
    UI->>API: Decisión con versión
    API->>DB: Confirmar victoria, recibo y saldos
    DB-->>API: Commit
    API--xUI: Respuesta perdida
    UI->>API: GET del combate concreto
    API-->>UI: Estado final sin eventos
    UI->>API: GET del intento al abrir el resultado
    API-->>UI: Recibo histórico
```

Una pérdida de respuesta no permite deducir si hubo commit. Se consulta el combate concreto y se muestra el estado confirmado sin repetir la acción ni inventar eventos. Un 409 se recupera mediante GET del recurso conocido. Si se desconoce el ID al crear, se consulta el intento activo.

`PartyStore` pertenece a la página. Cada activación de `/party` hace un GET con respuesta `Cache-Control: no-store`. `PartyApiService` comparte solo la petición de una misma operación. F5 recrea el store. Si el navegador restaura el documento desde la caché de navegación, `pageshow` con `persisted` cancela la lectura anterior e inicia otra. Durante la carga se retiran los saldos anteriores. No se acumulan cantidades en el cliente. Un error de red permite reintentar la consulta.

## Verificación y protección de datos

1. Confirma la base local y el usuario de desarrollo sin imprimir credenciales. Antes de migrar una partida existente, crea una copia con `pg_dump -Fc`, inspecciónala con `pg_restore --list` y verifica la restauración en una base aislada. Conserva los archivos fuera del repositorio y restringe su acceso.
2. En una transacción de solo lectura y vista consistente, registra claves, recuentos, saldos y huellas SHA-256 por fila y tabla. Ordena por PK, normaliza fechas en UTC y ordena recursivamente las claves de los objetos conservando los arrays, nulos y snapshots completos. En el paso histórico de 7A a 7B se comparaban cinco tablas y se registraba la nueva referencia de seis. Para C1 sigue la [comparación de seis y siete tablas](campaign-runs.md#protección-de-datos-y-huellas-sha-256) y utiliza una referencia propia para la copia con recibos previos.
3. Comprueba la actualización de la copia y la instalación limpia de toda la cadena con `npm run db:migrate:deploy`. Revisa `npm run db:migrate:status`, `npm run db:migrate:diff` y los CHECK en PostgreSQL. Comprueba que se conservan los recibos históricos, sus fechas y destinatarios, sin concesiones retroactivas.
4. Ejecuta `npm test` desde la raíz para motor, API y Angular. Usa `npm run test:db` con `POSTGRES_DB` del proceso apuntando a una base temporal local ya migrada. La suite hace commits reales sobre fixtures exclusivos. Verifica los datos en conexiones independientes y elimina solo los recursos de prueba, empezando por los recibos si se limpian filas.
5. Para comprobar la persistencia, usa un usuario temporal por `DEV_USERNAME` y ejecuta la API compilada con `npm run start:api` y Angular con `npm run dev:web` en procesos separados. Juega, recarga el resultado y vuelve al grupo. Comprueba un GET de party por activación. Reinicia solo la API con la misma configuración y compara el recibo y los saldos.

Las [pruebas de aventura](../apps/api/test/adventure.db-spec.ts) cubren contratos, compatibilidad, importes, reservas y corrupción. Las [pruebas de rollback](../apps/api/test/reward-rollback.db-spec.ts) interrumpen escrituras, fuerzan errores SQL y comparan el estado íntegro antes del reintento. Las [pruebas de concurrencia](../apps/api/test/reward-concurrency.db-spec.ts) usan conexiones independientes, `pg_blocking_pids` y `NOWAIT`. Comprueban ambos órdenes de victoria y abandono, el solapamiento con creación, la exclusión de reservas y el avance de acciones ordinarias con las filas económicas bloqueadas. Para alcanzar ambos órdenes de escritura frente a creación se simula una lectura preliminar desactualizada. Los bloqueos e inserciones son reales.

### Alcance verificado y límites

En la verificación histórica de 7B en Chrome se completaron cuatro guaridas nuevas con un mismo grupo temporal. El paso de 0 a 100 de oro y de 0 a 400 XP por personaje mantuvo el nivel 1. Se comprobó un caído, el acceso a un resultado anterior, F5, dos pestañas con la misma revisión, una respuesta interrumpida después del commit y un reinicio de NestJS. Se probaron también el entrenamiento, una guarida de 7A, derrota y abandono. La victoria automática de apertura se cubre con fixtures deterministas, ya que el contenido jugable no la produce.

El recibo es inmutable desde la aplicación. La PK impide duplicarlo y la FK protege su intento. La coherencia entre el estado y la existencia del recibo depende del cierre transaccional del servidor. Una alteración directa mediante SQL queda fuera de esa garantía. El acceso sigue limitado a la identidad provisional de desarrollo. El recibo conserva su formato económico. No permite atribuir una subida a una victoria concreta.
