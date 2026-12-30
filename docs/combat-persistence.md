# Persistencia y reanudación del combate

El servidor guarda en PostgreSQL el último punto estable del encuentro. Al responder a una decisión, entrega ese estado en una forma pensada para presentar el combate y añade los eventos que acaba de generar. Si la aplicación se reinicia, basta con leer el estado guardado y resolver las definiciones de contenido que usó esa partida.

Para jugar desde PowerShell, consulta los [contratos y ejemplos HTTP](api.md). Para estudiar los cálculos, las fases transitorias y la duración de los efectos, consulta la [guía del motor](combat-engine.md).

## Organización de la API

[`CombatModule`](../apps/api/src/modules/combat/combat.module.ts) importa `UsersModule`, `ContentModule` y `PrismaModule`. Cada petición recorre las capas siguientes.

| Componente                                                                  | Responsabilidad                                                                                                 |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [CombatController](../apps/api/src/modules/combat/combat.controller.ts)     | Recibe las peticiones, valida el UUID y el cuerpo y establece el estado HTTP.                                   |
| [CurrentUserService](../apps/api/src/modules/users/current-user.service.ts) | Resuelve en el servidor el identificador del usuario de desarrollo.                                             |
| [CombatService](../apps/api/src/modules/combat/combat.service.ts)           | Coordina lecturas, validaciones y operaciones del motor. Decide el resultado de la aventura de entrenamiento.   |
| [CombatRepository](../apps/api/src/modules/combat/combat.repository.ts)     | Selecciona los datos necesarios y controla transacciones, propiedad y escrituras condicionales mediante Prisma. |
| [ContentService](../apps/api/src/modules/content/content.service.ts)        | Resuelve y valida el catálogo estático que corresponde al encuentro.                                            |
| [CombatantFactory](../apps/api/src/modules/combat/combatant.factory.ts)     | Construye las entradas del motor con personajes y enemigos independientes.                                      |
| [ServerDiceRoller](../apps/api/src/modules/combat/dice-roller.ts)           | Proporciona las tiradas que solicita el motor. NestJS permite sustituir el proveedor en pruebas.                |
| [@rpg/engine](../packages/engine/src/index.ts)                              | Resuelve iniciativa, costes, efectos, IA, acciones legales y desenlace. Define el esquema del snapshot.         |
| [CombatMapper](../apps/api/src/modules/combat/combat.mapper.ts)             | Construye el contrato HTTP y enriquece las opciones legales con la información que verá el jugador.             |

NestJS importa el motor a través de `@rpg/engine`. El paquete sigue siendo independiente de HTTP y Prisma. La API le entrega el catálogo de habilidades y el proveedor de dados juntos en `CombatContext`. En el servidor, `ServerDiceRoller.roll(sides)` usa `randomInt(1, sides + 1)` de Node.js. El límite superior es exclusivo, por lo que un d20 puede dar del 1 al 20.

## Del personaje persistente al participante

El `Character` de la base de datos conserva la identidad, los atributos y la progresión. El `Combatant` representa su situación durante un único encuentro. Perder puntos de golpe (HP) o gastar un espacio de conjuro afecta al intento en curso, incluido el paso al [siguiente encuentro](adventure-flow.md#grupo-y-desgaste).

Al crear una partida, el repositorio consulta los campos de los personajes con `partySlot` distinto de `null`. La factoría conserva el slot 0, excluye las reservas y ordena por posición. Asigna los identificadores locales `p1`, `p2`, `p3` según ese orden y conserva el UUID original en `source.characterId`. El identificador `p1` describe al primer integrante activo. La iniciativa determinará quién juega primero.

Cada entrada se construye con el nombre, el nivel, los seis atributos y los HP máximos del personaje. La clase aporta las competencias en salvaciones, la clase de armadura (CA) base, el repertorio y los recursos. Se inicia el entrenamiento con HP y recursos completos.

| Clase     | CA base | Habilidades                        | Espacios de conjuro de nivel 1 (personaje 1 → 2) |
| --------- | ------: | ---------------------------------- | -----------------------------------------------: |
| `fighter` |      16 | Espadazo                           |                                            0 → 0 |
| `cleric`  |      15 | Espadazo, Curación y Protección    |                                            2 → 3 |
| `wizard`  |      12 | Proyectil ígneo y Explosión arcana |                                            2 → 3 |

El [encuentro de entrenamiento](../apps/api/src/modules/content/training.ts) utiliza dos instancias de la definición `goblin`. Ambas conservan `source.enemyId = "goblin"`. Sus identificadores `e1` y `e2` permiten elegir un objetivo concreto y guardar HP, acciones y efectos por separado.

## Catálogo y tres versiones independientes

El entrenamiento selecciona `training-ground` en versión `1.0.0` con la patrulla en el índice 0. `ContentService.adventure()` resuelve la definición por identificador y versión. `encounter()` busca el índice de encuentro en esa definición. Al arrancar, el servicio valida las [habilidades](../apps/api/src/modules/content/abilities.ts) con `abilityDefinitionSchema`, comprueba sus referencias y costes y congela las definiciones compartidas.

| Campo                            | Valor inicial | Qué controla                                                                                                |
| -------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------- |
| `combats.version`                | `0`           | Revisión de la fila. Aumenta una vez por decisión confirmada y se envía al servidor como `expectedVersion`. |
| `snapshot.schemaVersion`         | `1`           | Forma del documento JSON que el motor sabe interpretar.                                                     |
| `adventure_runs.content_version` | `1.0.0`       | Definiciones de juego necesarias para continuar esta aventura.                                              |

Por ejemplo, tras dos decisiones confirmadas el combate tiene `version = 2` y conserva las otras dos versiones. Una versión desconocida del contenido impide continuar. El documento se conserva y el servidor devuelve `CONTENT_VERSION_NOT_FOUND`. Así se evita aplicar silenciosamente definiciones distintas a una partida existente.

## Creación y primera decisión

`POST /api/combats` acepta una petición sin cuerpo o con `{}`. El servidor elige la aventura y el grupo del usuario actual. Antes de tirar comprueba que la party tenga participantes activos y que pueda iniciar otra aventura.

```mermaid
sequenceDiagram
    participant C as Cliente
    participant S as CombatService
    participant R as CombatRepository
    participant M as Motor
    participant P as PostgreSQL
    C->>S: POST /api/combats
    S->>R: Buscar grupo del usuario y aventura activa
    R->>P: Leer grupo, participantes y actividad
    P-->>R: Datos del grupo
    R-->>S: Datos para la creación
    S->>S: Resolver contenido y construir participantes
    S->>M: createCombat y advanceCombat
    M-->>S: Estado estable y eventos iniciales
    S->>S: Validar snapshot y decidir estados
    S->>R: Crear entrenamiento
    R->>P: BEGIN
    R->>P: Insertar AdventureRun
    R->>P: Insertar Combat en versión 0
    R->>P: COMMIT
    R-->>S: Identificadores y versión
    S-->>C: 201 con estado, menú y eventos
```

`createCombat()` tira la iniciativa individual. `advanceCombat()` recorre las fases automáticas hasta la primera decisión humana o el final. Si ambos goblins ganan la iniciativa, la respuesta de creación ya incorpora sus acciones. Si derrotan al grupo antes de la primera decisión, se guardan el combate perdido y la aventura fallida directamente en la creación, con versión 0.

### Dos solicitudes de creación simultáneas

La consulta inicial permite distinguir un combate activo de otra aventura incompatible. Entre esa lectura y la inserción puede llegar una segunda petición. Los [índices parciales existentes](database.md#sql-manual) limitan las aventuras activas a una por party y los combates activos a uno por aventura.

La creación distingue el índice parcial de intento activo del resto de errores de unicidad. En `POST /api/combats`, una colisión devuelve 409 `ACTIVE_COMBAT_EXISTS` si hay un combate activo o `ACTIVE_ADVENTURE_EXISTS` entre encuentros. La [clasificación de P2002](adventure-flow.md#transacciones-y-conflictos) también cubre la continuación. Un fallo al insertar el combate revierte la creación de su aventura.

## Cómo se guarda y recupera una partida

El motor trabaja con `CombatState`, que admite fases intermedias. El servidor aplica `combatSnapshotSchema.safeParse()` al estado estable antes de insertarlo o actualizarlo, y también al recuperar el documento para una consulta o acción. Prisma recibe el objeto validado como valor de la columna JSONB. Un documento almacenado correctamente cumple `jsonb_typeof(snapshot) = 'object'`.

El snapshot incluye el orden de iniciativa, el índice de turno, la ronda y los combatientes con su estado temporal. El catálogo, los dados, los servicios y el historial de eventos permanecen fuera del documento. Las fases `TURN_START`, `RESOLVING_ACTION` y `TURN_END` se resuelven en memoria.

El esquema del motor comprueba la estructura y la coherencia interna. En [combat-state.ts](../apps/api/src/modules/combat/combat-state.ts), `readSnapshot()` comprueba además la correspondencia con los registros relacionales y `inspectRun()` valida el índice y el historial de la aventura. `checkReferences()` verifica que las clases y los enemigos existan en el catálogo y que sus repertorios coincidan con las habilidades guardadas, incluido su orden de prioridad.

| `Combat.status` | `snapshot.phase`  | `snapshot.outcome` | `AdventureRun.status`        | `finishedAt`    |
| --------------- | ----------------- | ------------------ | ---------------------------- | --------------- |
| `ACTIVE`        | `AWAITING_ACTION` | `null`             | `ACTIVE`                     | `null`          |
| `VICTORY`       | `FINISHED`        | `VICTORY`          | `COMPLETED`                  | Fecha de cierre |
| `VICTORY`       | `FINISHED`        | `VICTORY`          | `ACTIVE` entre encuentros    | `null`          |
| `VICTORY`       | `FINISHED`        | `VICTORY`          | `ABANDONED` entre encuentros | Fecha de cierre |
| `ABANDONED`     | `AWAITING_ACTION` | `null`             | `ABANDONED`                  | Fecha de cierre |
| `DEFEAT`        | `FINISHED`        | `DEFEAT`           | `FAILED`                     | Fecha de cierre |

Una incoherencia bloquea la operación y conserva la última fila guardada. El diagnóstico se registra en el servidor. El cliente recibe un código de error y no necesita conocer el contenido del documento dañado.

### Propiedad y lectura consistente

`CurrentUserService` resuelve `DEV_USERNAME` únicamente en desarrollo. El cliente no elige al usuario, a la party ni al actor. La consulta por identificador restringe la búsqueda a la relación `Combat → AdventureRun → Party → User`. Desde [C1](campaign-runs.md) exige además `Party.campaignRunId IS NULL` en los accesos clásicos. Un combate inexistente, ajeno o de un grupo narrativo produce `404 COMBAT_NOT_FOUND` antes de comprobar la versión remitida.

`CombatRepository.find()` utiliza una transacción de lectura con aislamiento `RepeatableRead`. Prisma puede cargar el combate y su aventura mediante varias consultas. Con este aislamiento todas observan la misma revisión de los datos, incluso si otra petición confirma la victoria entre las dos consultas.

- `GET /api/combats/active` devuelve el combate actual. Si la party clásica existe y no hay combate activo, devuelve `204` sin cuerpo. Si solo hay campañas o falta cualquier grupo, devuelve `404 PARTY_NOT_FOUND`.
- `GET /api/combats/:combatId` también permite recuperar un combate finalizado.

Los dos GET dejan intactos el documento y su versión. Al reiniciar el servidor, la consulta recupera la iniciativa, los HP y los recursos guardados. No repite las tiradas ni vuelve a ejecutar los turnos enemigos.

## Resolución de una acción

`POST /api/combats/:combatId/actions` recibe una revisión esperada y la intención del jugador. Los [esquemas de petición](../apps/api/src/modules/combat/schemas/combat-request.ts) rechazan campos adicionales, incluido `actorId`. El servidor lo obtiene de `initiativeOrder[turnIndex]`.

```json
{
  "expectedVersion": 0,
  "action": { "type": "USE_ABILITY", "abilityId": "sword-strike", "targetIds": ["e1"] }
}
```

Este ejemplo requiere que el turno corresponda a alguien con Espadazo y que `e1` sea un objetivo legal. Para pasar, usa `{ "type": "END_TURN" }` en `action`. Para una habilidad colectiva como Explosión arcana envía `targetIds: []`. El motor decide qué enemigos reciben el efecto.

```mermaid
sequenceDiagram
    participant C as Cliente
    participant S as CombatService
    participant R as CombatRepository
    participant M as Motor
    C->>S: POST de acción con expectedVersion
    S->>R: Leer combate del usuario
    R-->>S: Fila y aventura asociada
    S->>S: Comprobar versión, estado, snapshot y contenido
    S->>M: executeAction con el actor del turno
    alt Decisión ilegal
        M-->>S: Error de dominio
        S-->>C: 422 sin escritura
    else Acción aceptada
        M-->>S: Estado y eventos de la acción
        S->>M: advanceCombat hasta el punto estable
        M-->>S: Estado y eventos automáticos
        S->>S: Validar snapshot y decidir cierre
        S->>R: Guardar con versión esperada
        alt Transacción confirmada
            R-->>S: Escritura confirmada
            S-->>C: 200 con nueva versión y eventos
        else Versión desplazada
            R-->>S: Conflicto
            S-->>C: 409 COMBAT_VERSION_CONFLICT
        end
    end
```

Una sola petición puede incluir la acción del personaje, el final de su turno, varios turnos enemigos y el inicio de una ronda. `resolveTurn()` completa esos cálculos antes de abrir la transacción de escritura. Si falla el avance, por ejemplo por el límite de pasos automáticos, se mantiene la revisión anterior.

## Concurrencia optimista y atomicidad

La comparación inicial de `expectedVersion` descarta pronto una decisión obsoleta. Si hay una recompensa prevista para esa victoria final, el repositorio bloquea primero el grupo. En todos los casos bloquea la fila de la aventura, relee la situación y exige una escritura condicional mediante `updateMany`. La misma sentencia debe encontrar el identificador, la versión y el estado `ACTIVE` del combate y verificar la asociación con la aventura activa del propietario. La actualización sustituye el snapshot, asigna el estado e incrementa la versión en uno.

```mermaid
sequenceDiagram
    participant A as Petición A
    participant P as PostgreSQL
    participant B as Petición B
    A->>P: Leer combate
    P-->>A: Versión 4
    B->>P: Leer combate
    P-->>B: Versión 4
    A->>P: Bloquear aventura y releer
    A->>P: Actualizar si sigue activo en versión 4
    B->>P: Solicitar bloqueo de la aventura
    P-->>A: Una fila actualizada
    A->>P: COMMIT de versión 5
    P-->>B: Bloqueo y relectura de versión 5
    B->>P: ROLLBACK
    Note over A,B: A recibe 200 y B recibe 409
```

Cualquiera de las dos operaciones puede ganar. Si la escritura afecta a cero filas, el repositorio lanza una excepción dentro de la transacción. La petición perdedora devuelve `COMBAT_VERSION_CONFLICT` sin entregar sus eventos. El cliente debe consultar el combate actualizado y volver a elegir una acción. El servidor no reintenta automáticamente. Esta protección evita aplicar dos decisiones a la misma revisión. La API carece de un mecanismo de idempotencia para recuperar la respuesta de una petición perdida.

### Cierre de la aventura

La aplicación usa `encounterStatus()` para resolver el cierre. En el entrenamiento una victoria supone `COMPLETED` y una derrota `FAILED`. En la guarida se aplica la [máquina de estados completa](adventure-flow.md#estados-y-coherencia). El siguiente diagrama se limita al desenlace natural del entrenamiento.

```mermaid
stateDiagram-v2
    state "AdventureRun ACTIVE · Combat ACTIVE" as Playing
    state "AdventureRun COMPLETED · Combat VICTORY" as Won
    state "AdventureRun FAILED · Combat DEFEAT" as Lost
    [*] --> Playing: Primera decisión
    [*] --> Lost: Derrota en la apertura
    Playing --> Playing: Nueva decisión
    Playing --> Won: Victoria
    Playing --> Lost: Derrota
    Won --> [*]
    Lost --> [*]
```

Para cerrar la aventura tras una decisión, la transacción exige exactamente una fila modificada en la escritura condicional del combate y después otra en la de su aventura activa. La segunda actualiza el estado y `finishedAt`. Si falla, la excepción revierte también el snapshot, el estado del combate y el incremento de versión. En la guarida 1.1.0, la victoria final también exige el [recibo y los incrementos económicos](adventure-rewards.md#cierre-transaccional) en esa transacción. Las demás resoluciones conservan los saldos. Siempre se mantienen los niveles y los atributos de los personajes.

## Respuesta, menú y eventos efímeros

El [DTO de respuesta](../apps/api/src/modules/combat/dto/combat-response.dto.ts) permite reconstruir la vista tras cualquier GET. `CombatMapper` usa `getAvailableActions()` y añade el nombre, la descripción, la selección de objetivos y los costes de cada habilidad ofrecida. Para ejecutar una opción se envían únicamente los campos de la intención. Cuando el encuentro termina, `availableActions` queda vacío y `activeCombatantId` vale `null`.

La CA efectiva incluye los modificadores temporales. El motor ya contaba con el cálculo en `effectiveArmorClass()`. Se añadió su exportación pública para que el DTO muestre el mismo valor que utiliza un ataque y mantener una única implementación de la regla.

Los POST conservan el orden de los hechos del motor. La creación concatena los eventos de iniciativa y apertura. Las acciones concatenan los eventos de la decisión y el avance automático. Ambos GET devuelven `events: []`. Los eventos sirven para explicar la transición recién confirmada. La partida se reanuda leyendo el snapshot.

## Errores HTTP

La respuesta de error contiene un código estable como `{ "code": "INVALID_TARGET" }`. El cliente puede decidir si debe corregir la intención, consultar la última versión o mostrar una incidencia.

| HTTP | Códigos representativos                                                                                     | Interpretación                                                 |
| ---- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 400  | `INVALID_REQUEST`, `INVALID_COMBAT_ID`                                                                      | Forma de la petición o UUID incorrectos.                       |
| 403  | `DEV_ACCESS_DISABLED`                                                                                       | Acceso provisional deshabilitado.                              |
| 404  | `DEV_USER_NOT_FOUND`, `PARTY_NOT_FOUND`, `COMBAT_NOT_FOUND`                                                 | Recurso ausente o combate fuera del alcance del usuario.       |
| 409  | `ACTIVE_COMBAT_EXISTS`, `ACTIVE_ADVENTURE_EXISTS`                                                           | Ya hay un intento activo.                                      |
| 422  | `PARTY_NOT_READY`                                                                                           | Falta una formación jugable.                                   |
| 409  | `COMBAT_VERSION_CONFLICT`, `COMBAT_ALREADY_FINISHED`                                                        | La decisión ya no se puede aplicar a esa revisión.             |
| 422  | `INVALID_TARGET`, `INVALID_TARGET_COUNT`, `ABILITY_NOT_KNOWN`, `INSUFFICIENT_RESOURCES`                     | El motor rechaza la decisión.                                  |
| 500  | `INVALID_COMBAT_SNAPSHOT`, `UNSUPPORTED_SNAPSHOT_VERSION`, `CONTENT_VERSION_NOT_FOUND`, `CONTENT_NOT_FOUND` | Los datos o el catálogo impiden continuar.                     |
| 500  | `COMBAT_ENGINE_ERROR`, `INTERNAL_SERVER_ERROR`                                                              | Error interno del motor o fallo inesperado.                    |
| 503  | `DATABASE_UNAVAILABLE`                                                                                      | Fallo de disponibilidad de PostgreSQL identificado por la API. |

## Estrategia de pruebas

Desde la raíz, `npm test` comprueba el motor, la API y Angular sin servidor PostgreSQL. Las pruebas ordinarias de la API inyectan dados controlados y aíslan el acceso a datos. El motor real resuelve los ejemplos de combate.

`npm run test:db` requiere PostgreSQL local y `NODE_ENV=development`. Las [pruebas de combate](../apps/api/test/combat.db-spec.ts) usan NestJS, Supertest y Prisma. El recorrido completo crea un combate, actúa, cierra la instancia de NestJS y recupera el estado desde otra. Continúa con un número acotado de decisiones, verifica el cierre del encuentro y empieza otro entrenamiento. También comprueba la ausencia de cambios en el grupo persistente.

Las carreras necesitan datos de preparación confirmados para que las dos conexiones puedan leerlos. Cada caso usa usuarios y una party temporales. Al terminar, la limpieza se limita a esos identificadores y respeta el orden de las claves foráneas. Primero elimina los combates y las aventuras de la party de prueba y luego sus personajes, la party y los usuarios temporales.

- **Acciones simultáneas.** Dos aplicaciones con clientes Prisma independientes preparan ataques contra enemigos distintos. Una barrera en la prueba permite que ambas lean la misma revisión antes de iniciar las escrituras reales. Se compara el JSONB validado con Zod con el snapshot de la petición ganadora y se verifica un único incremento.
- **Creaciones simultáneas.** La barrera coloca ambas peticiones antes de las inserciones. La prueba comprueba que queda una única aventura con su combate asociado.
- **Reversión.** Una extensión de Prisma empleada únicamente en la prueba hace que la actualización de la aventura no encuentre filas. El caso verifica que PostgreSQL revierte la actualización previa del combate.

## Límites actuales

El entrenamiento consta de un encuentro y la guarida de dos. Ambos permiten abandonar sin alterar la ficha permanente del grupo. La identidad provisional se comparte entre los clientes del mismo servidor de desarrollo. Se mantiene la primera versión del snapshot.

## Nivel histórico

Al crear, ambos endpoints [revalidan la ficha tras bloquear Party](character-progression.md). La factoría resuelve el perfil permanente y los máximos antes de tirar iniciativa. Un snapshot v1 conserva sus propios nivel, HP máximos y capacidades. Se verifican la clase y la identidad del participante activo. Al continuar se toma el desgaste del encuentro anterior. La victoria premiada aplica la progresión a la ficha permanente bloqueada y confirma combate, intento, recibo y saldos de forma atómica.
