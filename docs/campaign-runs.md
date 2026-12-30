# C1 · Partidas de campaña

> Documento histórico de C1. Para la quinta migración, sigue el [procedimiento de C2](c2-deployment.md). La [interfaz narrativa](narrative-ui.md) describe la edición jugable actual.

En [Campañas](http://localhost:4200/campaigns) se puede crear y volver a abrir una partida de **La última campanada**. Al elegir nombre y clase, el servidor guarda la partida, el grupo y el protagonista en una sola operación. Ese es el primer autoguardado. C1 llega hasta la ficha inicial. La primera escena queda para C2.

Una **definición** describe un guion versionado del catálogo. Una **partida** (`CampaignRun`) pertenece a una cuenta, tiene UUID propio y fija la definición, las reglas y el modo de progresión. Dos partidas pueden compartir el guion, el nombre y la clase y conservar grupos, fichas y progreso independientes. La URL del detalle identifica la partida abierta en cada pestaña. La cuenta carece de una selección global.

El [grupo clásico](api.md#get-apiparty) conserva sus aventuras, combates, recompensas y saldos. Se puede seguir jugando en `/party`, `/adventures` y `/combat` incluso con varias campañas activas.

> **Antes de ejecutar C1**, comprueba el destino PostgreSQL. Para validar la integración, el seed y la API de esta versión usa una base temporal migrada. La base habitual `rpg_web` permanece en 7C hasta la [migración manual posterior a la fusión](#migración-manual-de-rpg_web-después-de-fusionar-c1-en-main).

## Modelo relacional y migración

El [esquema Prisma](../apps/api/prisma/schema.prisma) distingue la propiedad del grupo y su pertenencia opcional a una campaña. El diagrama muestra las cardinalidades físicas. El servicio exige un grupo al leer una partida confirmada.

```mermaid
erDiagram
    users ||--o{ campaign_runs : guarda
    users ||--o{ parties : posee
    campaign_runs |o--o| parties : vincula
    parties ||--o{ characters : agrupa
    parties ||--o{ adventure_runs : inicia
    adventure_runs ||--o{ combats : contiene
    adventure_runs ||--o| adventure_rewards : genera

    campaign_runs {
        uuid id PK
        uuid user_id FK
        text campaign_id
        text content_version
        text ruleset_version
        text progression_mode
        campaign_run_status status
        text outcome
        integer version
        uuid creation_key
        text creation_fingerprint
        timestamptz created_at
        timestamptz updated_at
        timestamptz ended_at
    }
    parties {
        uuid id PK
        uuid user_id FK
        uuid campaign_run_id FK, UK
        integer gold
    }
    characters {
        uuid id PK
        uuid party_id FK
        boolean is_protagonist
        integer protagonist_ordinal
        varchar companion_id
        smallint party_slot
    }
```

La cuarta migración [`20261230074800_add_campaign_runs`](../apps/api/prisma/migrations/20261230074800_add_campaign_runs/migration.sql) se aplica entre `BEGIN` y `COMMIT`. Crea el enum y la séptima tabla, y añade dos columnas opcionales sin reescribir los datos de las seis tablas anteriores. Al terminar, todos los grupos y personajes heredados conservan `NULL` en las columnas nuevas.

- **Propiedad.** `User.parties` y `User.campaignRuns` son colecciones. Tanto `parties.user_id` como `campaign_runs.user_id` referencian `users.id` con borrado restringido. La FK compuesta `parties_campaign_run_id_user_id_fkey` apunta de `(campaign_run_id, user_id)` a `campaign_runs(id, user_id)`, par declarado único. `MATCH SIMPLE` permite la referencia nula clásica. Con partida, exige el mismo dueño. `ON DELETE RESTRICT ON UPDATE RESTRICT` protege el vínculo.
- **Un grupo por partida como máximo.** `UNIQUE(campaign_run_id)` permite varios nulos. Prisma 7.10.0 requiere también `UNIQUE(campaign_run_id, user_id)` en el lado dependiente para expresar la relación uno a uno compuesta. Se reutiliza el escalar `userId` en ambas relaciones y hay una sola FK hacia `campaign_runs`.
- **Un grupo clásico por cuenta como máximo.** Tras comprobar que `parties_user_id_key` era un índice único independiente, se crea primero `parties_one_classic_per_user` sobre `(user_id) WHERE campaign_run_id IS NULL` y se retira solo aquel índice global. `parties_user_id_idx` cubre las consultas por propietario en ambos ámbitos. El `CHECK` manual `campaign_run_id IS NULL OR gold = 0` reserva el oro al grupo clásico.
- **Identidad y orden.** El índice único `campaign_runs_user_creation_key_key` protege `(user_id, creation_key)`. El listado usa `(user_id, created_at DESC, id DESC)`. La PK identifica cada partida, aunque se repitan la definición y el nombre del protagonista.

### Estado, desenlace y fechas

Los `CHECK` manuales de `campaign_runs` exigen `version >= 0`, `progression_mode = 'XP'` y `creation_fingerprint ~ '^[0-9a-f]{64}$'`. Para `campaign_id`, `content_version` y `ruleset_version` se exige `btrim(campo, E' \t\r\n') <> ''`. `status` representa la fase operativa y `outcome` reserva el código del desenlace. La definición validará el significado del código cuando exista la resolución narrativa.

| `status`             | `outcome`                                          | `ended_at`                      | Protagonista vigente                                        |
| -------------------- | -------------------------------------------------- | ------------------------------- | ----------------------------------------------------------- |
| `ACTIVE`             | `NULL`                                             | `NULL`                          | Exactamente uno                                             |
| `SUCCESSION_PENDING` | `NULL`                                             | `NULL`                          | Ninguno. El grupo puede estar vacío de personajes actuales. |
| `ENDED`              | `IS NOT NULL` y `btrim(outcome, E' \t\r\n') <> ''` | `IS NOT NULL` y `>= created_at` | Cero o uno                                                  |

Los `IS NOT NULL` evitan que una comparación desconocida satisfaga el `CHECK`. Se exige además `updated_at >= created_at`. La creación usa una sola instancia de `Date` para las dos columnas `timestamptz(3)`. El primer estado es `ACTIVE` con revisión 0. Consultar o repetir una creación ya confirmada conserva ambas fechas y la revisión, así como la ficha y los saldos.

### Protagonistas y sucesión

`is_protagonist` es un booleano obligatorio que identifica al protagonista **vigente**. `protagonist_ordinal` permite reconstruir la sucesión dentro del grupo. El índice parcial `characters_one_protagonist_per_party` limita a uno los vigentes. `UNIQUE(party_id, protagonist_ordinal)` conserva cada ordinal una sola vez y permite varios nulos. Se mantienen la unicidad de la posición y la incompatibilidad entre protagonista y `companion_id`.

| Ficha                           | `is_protagonist` | `protagonist_ordinal` | `party_slot`             |
| ------------------------------- | ---------------- | --------------------- | ------------------------ |
| Dario clásico                   | `true`           | `NULL`                | 0                        |
| Protagonista inicial de campaña | `true`           | 1                     | 0                        |
| Primer protagonista histórico   | `false`          | 1                     | `NULL`                   |
| Futuro sucesor                  | `true`           | 2                     | 0                        |
| Compañero                       | `false`          | `NULL`                | Posición activa o `NULL` |

Los cuatro `CHECK` nuevos de `characters` exigen que un ordinal presente sea positivo, impiden combinarlo con `companion_id` y exigen posición nula para un protagonista histórico o `party_slot IS NOT DISTINCT FROM 0` para el vigente. Esta última expresión rechaza también `NULL`.

La relación con el tipo de grupo se comprueba en la aplicación. Toda ficha clásica, incluido Dario, conserva el ordinal nulo. En campaña el protagonista necesita ordinal y el compañero carece de él. Un antiguo protagonista conserva su ordinal y queda fuera de las fichas actuales, incluidas las reservas. En C1 solo se crea el primer protagonista.

## Catálogo y ficha inicial

[`last-bell@1.0.0`](../apps/api/src/modules/content/campaigns.ts) fija `xp-v1`, progresión `XP`, nivel inicial 1, límite 2 y `maxSuccessions = 1`. La sucesión está prevista para una fase posterior. El catálogo ofrece las tres clases. La [fábrica del servidor](../apps/api/src/modules/campaigns/protagonist.factory.ts) usa las plantillas siguientes para la vista previa y la creación.

| Clase                | Fuerza | Destreza | Constitución | Inteligencia | Sabiduría | Carisma | PG máximos | `resourceLimits`     |
| -------------------- | -----: | -------: | -----------: | -----------: | --------: | ------: | ---------: | -------------------- |
| Guerrero (`fighter`) |     16 |       12 |           14 |           10 |        13 |       8 |         12 | `{}`                 |
| Clérigo (`cleric`)   |     10 |       12 |           14 |           10 |        16 |      13 |         10 | `{"spell_slot_1":2}` |
| Mago (`wizard`)      |      8 |       14 |           14 |           16 |        12 |      10 |          8 | `{"spell_slot_1":2}` |

Cada creación genera UUID nuevos y parte de 0 XP, ordinal 1, posición 0 y `companionId: null`. `getLevelProgress(0)` y `getClassResources` de `@rpg/engine` resuelven nivel y capacidades según [7C](character-progression.md). Las pruebas contrastan las seis puntuaciones y los PG con las [fichas iniciales](../apps/api/prisma/development-data.ts). El grupo clásico puede haber progresado o incluso faltar sin afectar a la plantilla.

### Nombre y Unicode

La [API](../apps/api/src/modules/campaigns/protagonist-name.ts) y [Angular](../apps/web/src/app/features/campaigns/models/protagonist-name.ts) tienen funciones puras equivalentes. El servidor valida siempre el nombre y usa el mismo resultado en la ficha y en la huella de creación.

1. Rechazar tipos ajenos a `string`, controles (`Cc`), caracteres de formato (`Cf`) y `Default_Ignorable_Code_Point` antes de recortar. Esto incluye tabulaciones y saltos de línea.
2. Normalizar a NFC. Sustituir cada secuencia de separadores `Zs` por un espacio U+0020 y quitar los exteriores. Mantener mayúsculas y acentos. Así, `"  Jose\u0301   Díaz  "` y `"José Díaz"` dan el mismo nombre.
3. Admitir de 2 a 24 **puntos de código** tras normalizar, medidos con `Array.from`. Una letra fuera del plano básico cuenta una vez. Una marca que siga descompuesta cuenta por separado. El límite cabe en `characters.name` (`varchar(50)`).
4. Cada palabra comienza por una letra Unicode y acepta letras y marcas asociadas. Entre palabras se permite un solo espacio, apóstrofo (`'` o `’`) o guion (U+002D, U+2010 o U+2011). Se rechazan signos en los extremos, separadores consecutivos distintos y marcas sin base.

## Responsabilidades en NestJS

- [`UsersModule`](../apps/api/src/modules/users/current-user.service.ts) resuelve el UUID desde `DEV_USERNAME` (por defecto `dev_player`) exclusivamente en desarrollo. Todas las pestañas de una instancia comparten esa identidad provisional.
- [`ContentModule`](../apps/api/src/modules/content/content.service.ts) valida y congela las definiciones. Distingue las disponibles de las archivadas. Al leer una partida busca exactamente `campaignId` y `contentVersion` entre ambas colecciones. Si falta esa versión se produce un error de integridad.
- [`CampaignsModule`](../apps/api/src/modules/campaigns/campaigns.module.ts) reúne dos controladores, `CampaignsService` y `CampaignRepository`. Los controladores aplican el contrato HTTP, el servicio resuelve propietario, idempotencia y elegibilidad, y el repositorio usa el cliente compartido de `PrismaModule` para las transacciones. El [mapeador](../apps/api/src/modules/campaigns/campaign.mapper.ts) comprueba grupo, propietario, contenido, reglas y protagonistas. Reutiliza `PartyMapper` para las fichas y construye DTO explícitos.
- Las lecturas de resumen y detalle usan `RepeatableRead`. Una consulta Prisma con relaciones recupera las partidas y sus grupos en conjunto, sin una consulta por partida. Se conserva la fila de la partida aunque falte el grupo. La cuenta ajena obtiene 404 antes de resolver el contenido y el dueño obtiene 500 ante la incoherencia.

## Contrato REST y ejemplos

Las cuatro rutas requieren la identidad de desarrollo. Rechazan parámetros de consulta, cuerpos en GET y campos adicionales en ambos objetos del POST. El [contrato REST](api.md#campañas-y-partidas) detalla errores y formatos.

| Operación                               | Resultado                                                                                                                                                      |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/campaigns`                    | 200 con las definiciones vigentes y la vista previa de cada clase.                                                                                             |
| `GET /api/campaign-runs`                | 200 con los resúmenes propios o `[]`, sin paginación, ordenados por fecha de creación e ID descendentes. `Cache-Control: no-store` incluso con la lista vacía. |
| `POST /api/campaign-runs`               | 201 al crear o 200 al recuperar la creación confirmada. Ambos devuelven el mismo ID y `Location`.                                                              |
| `GET /api/campaign-runs/:campaignRunId` | 200 con la partida propia y su grupo actual, con `Cache-Control: no-store`.                                                                                    |

El contrato de `GET /api/campaign-runs` en C1 es un **array en la raíz**, tanto para `[]` como para `[{...}]`. Si se incorpora paginación con un objeto envolvente, habrá que versionar el contrato o coordinar la migración de sus consumidores.

Para crear una partida, el cliente genera un UUID seguro por intención. La cabecera del ejemplo representa ese valor y debe enviarse una sola vez.

```http
POST /api/campaign-runs HTTP/1.1
Content-Type: application/json
Idempotency-Key: <UUID>

{
  "campaignId": "last-bell",
  "contentVersion": "1.0.0",
  "protagonist": { "name": "Dario", "classId": "fighter" }
}
```

El [controlador](../apps/api/src/modules/campaigns/campaigns.controller.ts) establece el estado y la cabecera con `@Res({ passthrough: true })` y devuelve el DTO a NestJS. Así conserva validación, interceptores, filtros y serialización. Una primera respuesta posible es la siguiente.

```http
HTTP/1.1 201 Created
Location: /api/campaign-runs/af54cf34-a78d-4272-8114-fa0e40331ba4
Content-Type: application/json

{"campaignRunId":"af54cf34-a78d-4272-8114-fa0e40331ba4"}
```

Tras la confirmación, `GET /api/campaign-runs` incluye un resumen como este.

```json
[
  {
    "campaignRunId": "af54cf34-a78d-4272-8114-fa0e40331ba4",
    "campaignId": "last-bell",
    "title": "La última campanada",
    "contentVersion": "1.0.0",
    "status": "ACTIVE",
    "outcome": null,
    "version": 0,
    "createdAt": "2026-12-30T12:00:00.000Z",
    "updatedAt": "2026-12-30T12:00:00.000Z",
    "endedAt": null,
    "protagonist": {
      "id": "ac1619ec-9f4b-4a64-a057-66a24fab96d9",
      "name": "Dario",
      "classId": "fighter",
      "level": 1
    }
  }
]
```

Al consultar `Location`, el detalle comparte los campos de partida y sustituye `protagonist` por `rulesetVersion`, `progressionMode`, `currentProtagonistId` y `party`. El identificador apunta a la única ficha del protagonista en `party.characters`. Si falta un vigente, tanto el resumen del protagonista como la referencia del detalle valen `null`. Los DTO omiten propietario, clave, huella y oro clásico.

## Idempotencia y transacción de creación

1. **Validar la intención.** Tras resolver la cuenta, [`parseCreation`](../apps/api/src/modules/campaigns/campaign-request.ts) recorre `req.rawHeaders` por pares, sin distinguir mayúsculas en el nombre. Exige una única línea `Idempotency-Key`, quita espacios exteriores del valor, convierte a minúsculas y valida el UUID. Ausencia, duplicado idéntico o distinto y lista con comas producen `400 INVALID_IDEMPOTENCY_KEY`. Con dos líneas reales, NestJS las recibe separadas por conexión directa. El proxy de desarrollo de Angular las combina en una línea con coma. Ambas rutas rechazan la petición sin consumir clave. Un intermediario que eliminara líneas sin dejar rastro impediría detectarlas en origen.
2. **Validar el cuerpo y calcular la huella.** El DTO exige el dominio global de `classId`. Una clase desconocida o mal formada produce `400 INVALID_REQUEST`. [`CampaignsService`](../apps/api/src/modules/campaigns/campaigns.service.ts) calcula SHA-256 sobre los bytes UTF-8 de `JSON.stringify(["create-campaign-v1", campaignId, contentVersion, normalizedName, classId])`. Conserva los 64 dígitos hexadecimales en minúsculas. El orden de las propiedades recibidas y las variantes equivalentes del nombre dan el mismo resultado.
3. **Buscar por usuario y clave.** Si la huella coincide, se devuelve 200 con el ID original. Una huella distinta produce `409 IDEMPOTENCY_KEY_REUSED`. Esta comprobación precede a la reevaluación del catálogo, incluso si la versión o la clase dejó de ofrecerse. La clave persiste en la partida a través de reinicios. Otra cuenta puede usar el mismo UUID y una nueva clave permite repetir todos los datos.
4. **Resolver una creación nueva.** Una campaña desconocida produce `404 CAMPAIGN_NOT_FOUND`. Una versión diferente de la vigente produce `409 CAMPAIGN_CONTENT_CHANGED`. Una clase del dominio global que la definición excluya produce `422 CLASS_NOT_AVAILABLE`. Solo las pruebas inyectan una definición restringida. Estos rechazos permiten reutilizar la clave.
5. **Confirmar todo o revertir todo.** En `ReadCommitted`, [`CampaignRepository.insert`](../apps/api/src/modules/campaigns/campaign.repository.ts) inserta la partida con clave y huella, el «Grupo de campaña» con oro 0 y la ficha inicial. Relee por ID y propietario dentro de la misma transacción y contrasta íntegramente lo persistido. Una diferencia, un fallo intermedio o una restricción incumplida revierte también la clave. Los lectores externos observan el conjunto completo después de confirmar. La creación no pide ningún bloqueo explícito del grupo clásico.

Cuando se incorpore un proxy inverso de producción, repite el ensayo con líneas duplicadas también a través de ese salto.

### Dos solicitudes simultáneas

La consulta previa puede devolver ausencia a las dos conexiones. Al competir por la misma combinación de usuario y clave, PostgreSQL espera la resolución de la primera escritura. Si se confirma, la otra inserción falla. Si se revierte, la segunda puede crear.

[`isCreationConflict`](../apps/api/src/modules/campaigns/campaign-errors.ts) reconoce el conflicto de PrismaPg únicamente si se cumplen **todas** las condiciones siguientes.

| Campo del error conocido de Prisma               | Valor                                 |
| ------------------------------------------------ | ------------------------------------- |
| `code`                                           | `P2002`                               |
| `meta.modelName`                                 | `CampaignRun`                         |
| `meta.driverAdapterError.cause.kind`             | `UniqueConstraintViolation`           |
| `meta.driverAdapterError.cause.originalCode`     | `23505`                               |
| `meta.driverAdapterError.cause.constraint.index` | `campaign_runs_user_creation_key_key` |

Para un error nativo se exige `code = 23505` y `constraint` con ese mismo nombre. Una colisión en otra clave, por ejemplo `characters_pkey`, sigue la ruta normal de error. Una vez revertida la transacción perdedora, el servicio vuelve a consultar por usuario y clave **fuera** de ella. Compara la huella para devolver 200 o 409. Si el ganador no aparece devuelve `500 CAMPAIGN_STATE_INCONSISTENT`. Ningún fallo genera un reenvío automático del POST.

## Auditoría de accesos y aislamiento

Un usuario puede tener solo campañas. Por ello, consultar la primera fila de `parties` por propietario sería ambiguo. [`classicParty(userId)`](../apps/api/src/modules/party/party.query.ts) exige propietario y `campaignRunId: null`. El índice parcial garantiza que `findFirst` con ambos predicados sea inequívoco. `classicPartyById` conserva además la PK y aplica los mismos predicados en `AND` para las consultas y conexiones únicas. La ruta narrativa exige el UUID de partida y la cuenta resuelta por NestJS.

| Acceso revisado                                                                   | Garantía                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`PartyService.getParty`](../apps/api/src/modules/party/party.service.ts)         | Solo grupo clásico, sin ordinales, con posición 0 válida y reservas al final. Sin grupo clásico mantiene `404 PARTY_NOT_FOUND`.                                                                                                                                                                                                                             |
| [Persistencia de intentos](../apps/api/src/modules/adventures/run-persistence.ts) | `readRun`, las lecturas del recibo, los filtros por ID y los bloqueos SQL verifican el grupo clásico. El detalle, la continuación y el abandono no aceptan un intento narrativo.                                                                                                                                                                            |
| [`CombatRepository`](../apps/api/src/modules/combat/combat.repository.ts)         | Revalida el candidato clásico al bloquear el grupo para iniciar. Acciones y detalle siguen la relación combate → intento → grupo. Con grupo clásico y sin actividad, ambos `/active` devuelven 204. Si falta ese grupo, aventuras mantiene 204 y combate devuelve `404 PARTY_NOT_FOUND`.                                                                    |
| [`grantReward`](../apps/api/src/modules/rewards/reward.repository.ts)             | Revalida dentro de la transacción que el intento `COMPLETED` pertenece a ese grupo clásico. Exige igualdad de participantes, destinatarios y fichas bloqueadas (`P = G = C`), clases coherentes, límites de saldo y una fila por actualización. Revisa de nuevo el resultado. Una incoherencia revierte recibo, oro, XP, nivel y PG con el cierre completo. |
| [`CampaignRepository`](../apps/api/src/modules/campaigns/campaign.repository.ts)  | El listado restringe por dueño. El detalle añade el ID. El reintento añade la clave. La FK compuesta protege al grupo y el mapeador comprueba el vínculo al leer.                                                                                                                                                                                           |
| [Seed](../apps/api/prisma/seed.ts) y [`db:check`](../apps/api/prisma/check.ts)    | El seed serializa por UUID de desarrollo con `pg_advisory_xact_lock`, busca o crea solo el grupo clásico y conserva sus fichas y saldos. Un conflicto de identidad revierte la operación. El diagnóstico lee los siete recuentos y comprueba las identidades iniciales en ese ámbito.                                                                       |
| [Progresión](../apps/api/src/modules/progression/reconciliation.ts)               | `progression:check` examina solo fichas clásicas en una vista de solo lectura. `progression:reconcile` exige confirmación, bloquea el grupo clásico solo si sigue perteneciendo al propietario del diagnóstico y revalida el ámbito y el ordinal al escribir. Conserva recibos y rechaza el nivel 2 con menos de 300 XP.                                    |
| [Pruebas de aislamiento](../apps/api/test/classic-isolation.db-spec.ts)           | Los escenarios crean usuarios identificados y grupos de ambos ámbitos, incluidos intentos narrativos sintéticos. Los datos confirmados para carreras se limpian por identidades de prueba, respetando las FK.                                                                                                                                               |

El orden relativo de bloqueos clásicos sigue siendo **Party → AdventureRun → Combat → Characters por UUID**. Se toman solo los necesarios. Un turno ordinario no bloquea el grupo ni sus fichas. Para futuras operaciones narrativas el orden previsto es **Party → CampaignRun → AdventureRun → Combat → Characters por UUID**.

## Angular y recuperación

[`CampaignApiService`](../apps/web/src/app/features/campaigns/data-access/campaign-api.service.ts) usa `HttpClient` y modelos de transporte propios. Solicita lecturas sin caché y verifica las respuestas. Cada página declara su propio store con Signals en `providers`. Los datos del catálogo, el formulario y la partida abierta tienen vidas independientes.

| Ruta                        | Estado local y recuperación                                                                                                                                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/campaigns`                | [`CampaignsStore`](../apps/web/src/app/features/campaigns/state/campaigns.store.ts) carga catálogo y listado en paralelo. Entrar de nuevo consulta el estado de PostgreSQL a través de la API.                         |
| `/campaigns/new`            | [`CampaignCreationStore`](../apps/web/src/app/features/campaigns/state/campaign-creation.store.ts) gestiona edición, envío, resultado incierto, confirmación y error corregible. La vista previa procede del catálogo. |
| `/campaigns/:campaignRunId` | [`CampaignDetailStore`](../apps/web/src/app/features/campaigns/state/campaign-detail.store.ts) carga el UUID de la URL y reutiliza la ficha visual de personaje. La ruta fija `new` se declara antes del parámetro.    |

### Cambio de partida A → B → A

Angular puede reutilizar la página al cambiar el parámetro. El detalle escucha `paramMap`, normaliza el UUID a minúsculas y descarta emisiones consecutivas iguales. Cada cambio cancela la suscripción anterior con `switchMap`, quita de inmediato la ficha previa y valida el UUID antes del GET. Solo la suscripción actual puede publicar datos o un error. El ID de la respuesta debe coincidir con el solicitado. Incluso al volver a A se ignoran los resultados del primer GET de A.

`takeUntilDestroyed` libera las suscripciones al salir. F5 reconstruye la página desde la URL. Si el navegador restaura la página desde su caché de navegación (BFCache), `pageshow.persisted === true` provoca una nueva lectura de lista o detalle, o la restauración de la creación. Un `pageshow` inicial ordinario evita esa segunda carga. La recuperación de partidas guardadas funciona también tras reiniciar la API.

### Solicitud pendiente y cambio K1 → K2

[`pending-creation.ts`](../apps/web/src/app/features/campaigns/state/pending-creation.ts) guarda en `sessionStorage`, bajo `rpg.pending-campaign-creation`, solo la versión de formato 1, el UUID de la solicitud y el cuerpo mínimo normalizado. La ficha, los saldos y el estado del juego permanecen en el servidor. La aplicación no usa `localStorage` para este flujo.

| Evento                                                                  | Comportamiento                                                                                                                                                                                                        |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Confirmación de un formulario válido                                    | Generar K1 con `crypto.randomUUID()`, congelar una copia independiente del cuerpo y guardarla antes del POST. El store y los controles impiden un segundo envío por doble clic o Enter.                               |
| Desconexión, tiempo agotado, 408, 5xx o confirmación ilegible           | Conservar la intención. Mostrar que la primera solicitud pudo haberse confirmado y ofrecer consultar las partidas.                                                                                                    |
| F5, Atrás, visitar el listado y volver, restaurar una pestaña duplicada | Validar formato, UUID, nombre normalizado y forma exacta del cuerpo. Recuperar sin considerar la restauración una edición y sin POST automático. Una pestaña duplicada puede recibir una copia inicial del pendiente. |
| Registro dañado o almacenamiento bloqueado                              | Descartar el registro corrupto sin enviar peticiones. Si no se puede persistir, conservar la copia en memoria mientras viva la página y advertir del riesgo al recargar.                                              |
| **Reintentar solicitud pendiente**                                      | Enviar solo K1 con su cuerpo congelado, incluso si cambió el catálogo. Si el primer envío se confirmó, el 200 recupera el mismo ID y sigue habiendo una partida.                                                      |
| **Descartar y empezar una nueva**                                       | Quitar K1 sin enviar un POST. La partida anterior podría existir. Un envío posterior crea K2 y, si K1 ya se confirmó, permite guardar una segunda partida con otro ID incluso usando el mismo nombre y clase.         |
| Editar nombre o clase, o cancelar explícitamente                        | Invalidar la intención. Deshacer la edición no restaura la clave. Salir de la página por navegación ordinaria conserva el pendiente.                                                                                  |
| 4xx definitivo                                                          | Retirar la intención fallida y mostrar el error. Si cambió la versión del contenido, volver a cargar el catálogo.                                                                                                     |
| 201 o 200 confirmado                                                    | Retirar de inmediato la intención antes de navegar a `/campaigns/:campaignRunId` con `replaceUrl: true`. Si falla la lectura del detalle, reintentar únicamente el GET.                                               |

La página separa los dos botones de solicitud pendiente con el enlace al listado y una explicación de las consecuencias. Ambos son accesibles por teclado. K1 y K2 designan intenciones distintas. Cada respuesta comprueba la identidad de la intención en memoria y la eliminación comprueba la clave almacenada. Si otra intención ocupa el registro, se restaura la vigente. Un error o éxito tardío de K1 no puede limpiar K2, alterar su formulario o navegar al detalle anterior.

## Estrategia de pruebas

- **Sin PostgreSQL.** `npm test` cubre los módulos, el catálogo, las plantillas, los contratos y Angular. Las baterías espejo de [NestJS](../apps/api/src/modules/campaigns/protagonist-name.spec.ts) y [Angular](../apps/web/src/app/features/campaigns/models/protagonist-name.spec.ts) declaran expectativas independientes para 1, 2, 24 y 25 puntos de código, Dario, Lyra y Aldren, equivalencias NFC, letras fuera del plano básico, espacios, signos, marcas, controles e invisibles.
- **PostgreSQL temporal.** `npm run test:db` incluye [integridad física](../apps/api/test/integrity.db-spec.ts), [aislamiento clásico](../apps/api/test/classic-isolation.db-spec.ts), [contrato HTTP](../apps/api/test/campaign-runs.db-spec.ts) y [carreras y rollback](../apps/api/test/campaign-concurrency.db-spec.ts). Se prueban las fechas iniciales iguales, actualización posterior, rechazo de fechas anteriores y reintento sin cambios. Las pruebas HTTP incluyen una cuenta con partidas idénticas, otra cuenta, una definición retirada y un grupo obligatorio ausente.
- **Concurrencia real.** Clientes independientes detienen la primera transacción tras insertar la ficha. Otra conexión comprueba visibilidad y bloqueos con `pg_stat_activity` y `pg_blocking_pids`. Se contrastan claves y cuerpos iguales o distintos, usuarios diferentes, reversión del primer escritor, ausencia del ganador e independencia del inicio clásico y la regularización. Las extensiones de Prisma en pruebas inyectan fallos tras cada inserción, al releer y por otra restricción única. Se comprueba que la clave queda disponible tras el rollback y que el siguiente reintento confirmado conserva el estado.
- **Navegador y transporte.** Comprobar A, B y modo clásico en pestañas simultáneas. Usar contextos independientes para identidades distintas. Interrumpir la respuesta después de confirmar el POST, restaurar el pendiente y probar ambos botones con los mismos datos. Contrastar la cantidad de partidas, los ID, F5 y el reinicio de la API. Comprobar la restauración real de BFCache observando `persisted`. Revisar teclado, foco, movimiento reducido y anchos de 320 a 1440 px. Para las cabeceras repetidas emplear un cliente que envíe líneas distintas tanto a la API como al proxy.

## Protección de datos y huellas SHA-256

Mientras se valida C1, `rpg_web` conserva seis tablas de dominio y las tres migraciones de 7C. La cuarta queda pendiente de forma intencionada. Limita la inspección de la base habitual a lecturas y un respaldo privado fuera del repositorio. Antes de ejecutar la API, migraciones, seed, pruebas o comandos administrativos de C1, fija `POSTGRES_DB` en el proceso y verifica servidor, puerto, usuario, base y esquema efectivos de la copia temporal. La base de sombra también debe ser independiente. Ante cualquier diferencia, detén la operación y comprueba la actividad y el destino.

[`campaign-integrity.ts`](../apps/api/prisma/campaign-integrity.ts) verifica la identidad efectiva y registra el instante de captura, el historial y los manifiestos dentro de una transacción `REPEATABLE READ READ ONLY` en UTC. Ordena por PK (`adventure_run_id` en recibos y `id` en el resto), ordena recursivamente las claves de cada objeto y conserva arrays, nulos, fechas, revisiones y snapshots completos. Registra columnas, recuentos, PK y SHA-256 de cada fila, tabla y conjunto.

| Entorno y momento                                 | Comparación                                                                                                                                                                                                                                                          |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Habitual y copia restaurada de 7C antes de migrar | `pre` fija la proyección histórica de `users`, `parties`, `characters`, `adventure_runs`, `combats` y `adventure_rewards`. Comprobar la copia contra la referencia.                                                                                                  |
| Copia de 7C con recibos previos                   | Guardar su propia referencia `pre`. Contrastar además UUID de participantes, nombres históricos, oro, XP, niveles, `experience_grants` y `granted_at`.                                                                                                               |
| Cada copia inmediatamente después de migrar       | `post` exige `campaign_runs` vacía y las dos columnas nuevas a `NULL`. Excluye solo estas adiciones para comparar todas las columnas anteriores y las primeras tres migraciones con la referencia correspondiente. Genera aparte la huella completa de siete tablas. |
| Instalación limpia y estados posteriores de C1    | `full` cubre todas las columnas de siete tablas. La instalación limpia carece de proyección previa. Comparar únicamente manifiestos del mismo alcance.                                                                                                               |
| Habitual al cerrar la validación                  | Repetir `pre` contra el inicio. Revisar por separado índices, restricciones, las tres migraciones originales y ausencia de objetos de C1. Investigar cualquier cambio sin alterar la referencia.                                                                     |

Solo después de la comparación histórica se pueden reabrir resultados y avanzar intentos en las copias temporales. Comprobar que la lectura conserva el recibo y los saldos. Retirar al final únicamente las bases temporales identificadas de la prueba. Conservar el respaldo y los manifiestos en privado.

## Límites y evolución

C1 permite crear y consultar. En C2, las decisiones deberán enviar `expectedVersion`, verificar propiedad y actualizar condicionalmente la revisión de campaña. Ante un conflicto, `409 CAMPAIGN_VERSION_CONFLICT` y un GET permitirán recuperar el estado. Esta revisión es independiente de `Combat.version`.

Las fases posteriores hasta C7b abordarán el recorrido narrativo, las decisiones, los hitos, el reclutamiento, el campamento, la formación, las heridas y la sucesión jugable, los desenlaces y la economía propia de campaña. C1 mantiene el combate y las recompensas clásicos. No hay endpoints de decisión, edición, sucesión ni cierre narrativo. La autenticación real sigue reservada a H8.

## Migración manual de `rpg_web` después de fusionar C1 en `main`

**Darío debe ejecutar este procedimiento después de revisar y fusionar C1.** Hasta entonces la base habitual conserva tres migraciones. El respaldo del ensayo de desarrollo solo sirve como evidencia de ese ensayo. Crea otro inmediatamente antes del despliegue.

Usa una sesión nueva de Windows PowerShell en la raíz y ejecuta los bloques en orden, en la misma sesión salvo donde se indica. Copia cada bloque completo, incluidos los delimitadores `. {` y `}` para que un fallo interrumpa el bloque. Si un comando falla, detente y conserva las evidencias. No edites `.env`. Los comandos fijan los valores del entorno local de este proyecto solo para la sesión. Las herramientas de PostgreSQL piden la contraseña en el terminal. Prisma y la utilidad de lectura la obtienen mediante la configuración del proyecto.

Ejecuta los pasos 1 a 7 en la **terminal 1**, el paso 8 en la **terminal 2** y el paso 9 en la primera, sin reiniciarla. Conserva la copia temporal ante cualquier fallo.

### 1. Confirmar la revisión y las herramientas

Detén la API, los observadores de cambios y cualquier escritor anterior en sus propias terminales con **Ctrl+C**. Cierra también Prisma Studio y clientes SQL. Mantén el servicio de PostgreSQL en marcha. Comprueba el commit fusionado contra el SHA completo que has revisado.

```powershell
. {
  $ErrorActionPreference = 'Stop'
  function Assert-RpgExit {
    if ($LASTEXITCODE -ne 0) { throw "Falló el comando anterior ($LASTEXITCODE)." }
  }
  git status --short --branch
  Assert-RpgExit
  git log -1 --format="%H %s"
  Assert-RpgExit
  $reviewed = Read-Host 'SHA completo de main tras la fusión revisada'
  function Assert-RpgRevision {
    if ($reviewed -cnotmatch '^[0-9a-f]{40}$' -or
        (git branch --show-current) -cne 'main' -or
        (git rev-parse HEAD) -cne $reviewed -or (git status --porcelain)) {
      throw 'Revisa la rama, el commit y el árbol de trabajo.'
    }
    Assert-RpgExit
  }
  Assert-RpgRevision
  fnm env --shell powershell | Out-String | Invoke-Expression
  fnm use 24.24.0
  Assert-RpgExit
  if ((node --version) -ne 'v24.24.0' -or (npm.cmd --version) -ne '11.19.1') { throw 'Revisa Node y npm.' }
  npm.cmd ci
  Assert-RpgExit
  npm.cmd run prisma -w @rpg/api -- -v
  Assert-RpgExit
  foreach ($tool in 'psql','pg_dump','pg_restore','createdb','dropdb') {
    $version = & $tool --version
    Assert-RpgExit
    $version
    if ($version -notmatch ' 17\.') { throw "Revisa $tool." }
  }
}
```

Comprueba Prisma CLI y Client 7.10.0, y PostgreSQL 17.12. Mantén detenido el código antiguo hasta el final.

### 2. Identificar el destino y la única migración pendiente

Los siguientes valores corresponden al servidor local de desarrollo. Contrástalos con tu configuración antes de continuar. `POSTGRES_DB` del proceso prevalece sobre el archivo de entorno. La utilidad [campaign-integrity.ts](../apps/api/prisma/campaign-integrity.ts) exige ese nombre también por argumento y comprueba la conexión dentro de una transacción de solo lectura.

```powershell
. {
  $env:NODE_ENV = 'development'
  $env:POSTGRES_HOST = '127.0.0.1'
  $env:POSTGRES_PORT = '5432'
  $env:POSTGRES_USER = 'rpg_local'
  $env:POSTGRES_DB = 'rpg_web'
  $env:API_PORT = '3000'
  $env:DEV_USERNAME = 'dev_player'
  $pg = @('-h', $env:POSTGRES_HOST, '-p', $env:POSTGRES_PORT, '-U', $env:POSTGRES_USER, '-W')
  function Read-RpgSql([string]$Database, [string]$Sql) {
    & psql.exe @pg -X -q -v ON_ERROR_STOP=1 -At -d $Database -c $Sql
    Assert-RpgExit
  }
  function Assert-RpgTarget([string]$Database) {
    $identity = Read-RpgSql $Database @'
SELECT current_database(), host(inet_server_addr()), inet_server_port(), current_user,
       current_schema(), current_setting('server_version') FROM pg_catalog.pg_database
WHERE datname = current_database();
'@
    Write-Host $identity
    if ($identity -cne "$Database|127.0.0.1|5432|rpg_local|public|17.12" -or
        $env:POSTGRES_DB -cne $Database -or $env:POSTGRES_HOST -cne '127.0.0.1' -or
        $env:POSTGRES_PORT -ne '5432' -or $env:POSTGRES_USER -cne 'rpg_local') {
      throw 'La identidad efectiva es distinta de la prevista.'
    }
    $other = Read-RpgSql $Database 'SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()'
    if ($other -ne '0') { throw 'Quedan otras sesiones. Identifica y cierra los escritores antes de continuar.' }
  }
  Assert-RpgTarget 'rpg_web'
  $folders = @(Get-ChildItem -LiteralPath 'apps/api/prisma/migrations' -Directory | Sort-Object Name)
  if ($folders.Count -ne 4 -or $folders[3].Name -cne '20261230074800_add_campaign_runs') {
    throw 'Revisa la lista de migraciones.'
  }
  function Assert-RpgHistory([string]$Database, [int]$Count) {
    $applied = @(Read-RpgSql $Database @'
SELECT migration_name, checksum, finished_at IS NOT NULL
FROM public._prisma_migrations WHERE rolled_back_at IS NULL ORDER BY migration_name;
'@)
    if ($applied.Count -ne $Count) { throw 'Historial inesperado.' }
    for ($i = 0; $i -lt $Count; $i++) {
      $sql = Join-Path $folders[$i].FullName 'migration.sql'
      $hash = (Get-FileHash -LiteralPath $sql -Algorithm SHA256).Hash.ToLowerInvariant()
      if ($applied[$i] -cne "$($folders[$i].Name)|$hash|t") { throw "Revisa $sql." }
      Write-Host $folders[$i].Name
    }
  }
  Assert-RpgHistory 'rpg_web' 3
  Get-Content -Encoding utf8 -LiteralPath (Join-Path $folders[3].FullName 'migration.sql')
}
```

Deben coincidir `20261229125226_init`, `20261229175913_add_abandoned_combat_status` y `20261229190749_add_adventure_rewards`. El cuarto SQL mostrado debe ser exactamente el revisado. La comprobación compara los checksums con los bytes del checkout, que usa LF.

### 3. Congelar la referencia de seis tablas y respaldar

`pre` lee las columnas originales y guarda por tabla sus nombres, el número de filas, cada PK con el SHA-256 de su fila y el SHA-256 de la colección. `historical.sha256` resume las seis tablas en orden `users`, `parties`, `characters`, `adventure_runs`, `combats`, `adventure_rewards`. Se usa `REPEATABLE READ READ ONLY` en UTC, `to_jsonb` ordenado por PK, ordenación recursiva de claves de cada fila con `sort()` y `JSON.stringify` en UTF-8. El orden de arrays se conserva. Ni el contenido de los personajes ni los valores de las claves de creación se imprimen. Guarda estos ficheros en privado.

```powershell
. {
  $tag = [guid]::NewGuid().ToString('N')
  $backupDir = Join-Path $env:LOCALAPPDATA "RPG-C1-$tag"
  New-Item -ItemType Directory -Path $backupDir | Out-Null
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  icacls.exe $backupDir /inheritance:r /grant:r "*${sid}:(OI)(CI)F"
  Assert-RpgExit
  $dump = Join-Path $backupDir 'rpg_web.dump'
  $reference = Join-Path $backupDir 'previa.json'
  function Save-RpgManifest([string]$Mode, [string]$Database, [string]$Name, [string]$Compare) {
    $file = Join-Path $backupDir $Name
    if (Test-Path -LiteralPath $file) { throw "Ya existe $file." }
    $parameters = @($Mode, $Database)
    if ($Compare) { $parameters += $Compare }
    $raw = & .\node_modules\.bin\tsx.cmd .\apps\api\prisma\campaign-integrity.ts @parameters
    Assert-RpgExit
    $result = $raw | ConvertFrom-Json
    $result.identity | Out-Host
    $raw | Set-Content -LiteralPath $file -Encoding utf8
    return $result
  }
  Assert-RpgTarget 'rpg_web'
  function Save-RpgActivity([string]$Database) {
    $raw = Read-RpgSql $Database @'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
WITH owned AS (
  SELECT p.id FROM public.users u JOIN public.parties p ON p.user_id = u.id
  WHERE u.username = 'dev_player'
), runs AS (
  SELECT r.* FROM public.adventure_runs r JOIN owned p ON p.id = r.party_id
)
SELECT jsonb_build_object(
  'partyId', (SELECT id FROM owned),
  'strayCombat', EXISTS (
    SELECT 1 FROM runs r JOIN public.combats c ON c.adventure_run_id = r.id
    WHERE c.status = 'ACTIVE' AND r.status <> 'ACTIVE'
  ),
  'run', (
    SELECT jsonb_build_object(
      'id', r.id, 'adventureId', r.adventure_id, 'contentVersion', r.content_version,
      'status', r.status, 'finishedAt', r.finished_at,
      'hasReward', EXISTS (SELECT 1 FROM public.adventure_rewards w WHERE w.adventure_run_id = r.id),
      'combats', (
        SELECT jsonb_agg(jsonb_build_object(
          'id', c.id, 'version', c.version, 'status', c.status,
          'encounterId', c.encounter_id, 'encounterIndex', c.encounter_index,
          'phase', c.snapshot->>'phase', 'outcome', c.snapshot->>'outcome',
          'hasOutcome', c.snapshot ? 'outcome'
        ) ORDER BY c.encounter_index)
        FROM public.combats c WHERE c.adventure_run_id = r.id
      )
    ) FROM runs r WHERE r.status = 'ACTIVE'
  )
);
COMMIT;
'@
    $activity = $raw | ConvertFrom-Json
    if (!$activity.partyId -or $activity.strayCombat) { throw 'Falta el grupo o hay combate activo en un intento cerrado.' }
    $run = $activity.run
    if ($null -ne $run) {
      $training = $run.adventureId -ceq 'training-ground' -and $run.contentVersion -ceq '1.0.0'
      $hideout = $run.adventureId -ceq 'goblin-hideout' -and $run.contentVersion -cin '1.0.0','1.1.0'
      if ((!$training -and !$hideout) -or $null -ne $run.finishedAt -or $run.hasReward -or !$run.combats) {
        throw 'Intento activo sin definición de 7C, sin encuentros, ya cerrado o con recibo.'
      }
      $ids = @('goblin-patrol')
      if ($hideout) { $ids += 'goblin-chief' }
      for ($i = 0; $i -lt $run.combats.Count; $i++) {
        $c = $run.combats[$i]
        $inCombat = $c.status -ceq 'ACTIVE' -and $i -eq $run.combats.Count - 1 -and
                    $c.phase -ceq 'AWAITING_ACTION' -and $null -eq $c.outcome
        $won = $c.status -ceq 'VICTORY' -and $i -lt $ids.Count - 1 -and
               $c.phase -ceq 'FINISHED' -and $c.outcome -ceq 'VICTORY'
        if ($i -ge $ids.Count -or $c.encounterIndex -ne $i -or $c.encounterId -cne $ids[$i] -or
            $c.version -lt 0 -or !$c.hasOutcome -or (!$inCombat -and !$won)) {
          throw "Encuentro incoherente en el intento activo, posición $i."
        }
      }
    }
    $raw | Set-Content -LiteralPath (Join-Path $backupDir 'actividad.json') -Encoding utf8
  }
  $before = Save-RpgManifest pre rpg_web 'previa.json'
  Save-RpgActivity 'rpg_web'
  $before.historical.sha256
  & pg_dump.exe @pg -Fc -d rpg_web -f $dump
  Assert-RpgExit
  $size = (Get-Item -LiteralPath $dump).Length
  if ($size -le 0) { throw 'Respaldo vacío.' }
  $digest = (Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash
  "$reviewed $size $digest $dump" | Tee-Object -FilePath (Join-Path $backupDir 'respaldo.txt')
  & pg_restore.exe --list $dump
  Assert-RpgExit
}
```

Las PK y las huellas de `previa.json` no permiten reconstruir la actividad. La consulta de solo lectura guarda por separado `actividad.json` con los datos del grupo de `dev_player` en 7C. Las subconsultas escalares fallan si hay varios grupos o intentos activos. Detente ante cualquier incoherencia. Mantén parados los escritores hasta el paso 7.

Revisa que el inventario incluya las tablas, sus datos y `_prisma_migrations`. El manifiesto de esta ejecución es la referencia válida aunque se haya jugado desde el ensayo.

### 4. Restaurar y ensayar en una base desechable propia

El identificador único de la copia se genera en la misma sesión. `createdb` y `dropdb` usan `postgres` como base de mantenimiento. Si la creación falla o el nombre estaba ocupado, no reutilices ni elimines esa base.

```powershell
. {
  $trial = "rpg_c1_verify_$tag"
  $trialOid = $null
  function Get-RpgTrialOid {
    if ($trial -cnotmatch '^rpg_c1_verify_[0-9a-f]{32}$' -or $trial -cne "rpg_c1_verify_$tag") {
      throw 'Nombre temporal inesperado.'
    }
    $oid = Read-RpgSql $trial 'SELECT oid FROM pg_database WHERE datname=current_database() AND datdba=current_user::regrole'
    if ($oid -notmatch '^[0-9]+$') { throw 'No se pudo identificar la copia propia.' }
    return $oid
  }
  & createdb.exe @pg --maintenance-db=postgres --template=template0 $trial
  Assert-RpgExit
  $trialOid = Get-RpgTrialOid
  "$trial $trialOid" | Tee-Object -FilePath (Join-Path $backupDir 'copia.txt')
  $env:POSTGRES_DB = $trial
  Assert-RpgTarget $trial
  if ((Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash -cne $digest) { throw 'El respaldo ha cambiado.' }
  & pg_restore.exe @pg --exit-on-error --single-transaction --no-owner --no-acl -d $trial $dump
  Assert-RpgExit
  Assert-RpgHistory $trial 3
  $verified = Save-RpgManifest pre $trial 'restaurada.json' $reference
  $verified.historical.sha256
}
```

`pre` con referencia exige igualdad de columnas, PK, huellas por fila y tabla, huella global y tres migraciones anteriores. Así se comprueba la restauración real antes de ensayar el cambio de esquema.

### 5. Ensayar el despliegue y comprobar el SQL manual

Esta función solo se invoca primero sobre la copia. `db:migrate:deploy` aplica las migraciones versionadas pendientes. Con el historial comprobado, solo corresponde aplicar `20261230074800_add_campaign_runs`. La comparación de Prisma se complementa con la consulta explícita de los catálogos de PostgreSQL.

```powershell
. {
  function Invoke-RpgC1Deploy([string]$Database, [string]$File) {
    Assert-RpgRevision
    Assert-RpgTarget $Database
    Assert-RpgHistory $Database 3
    npm.cmd run db:migrate:deploy
    Assert-RpgExit
    npm.cmd run db:generate
    Assert-RpgExit
    npm.cmd run db:migrate:status
    Assert-RpgExit
    npm.cmd run db:migrate:diff
    Assert-RpgExit
    Assert-RpgHistory $Database 4
    Read-RpgSql $Database @'
SELECT conrelid::regclass, conname, convalidated, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE connamespace='public'::regnamespace
  AND conrelid IN ('public.campaign_runs'::regclass, 'public.characters'::regclass,
                   'public.parties'::regclass)
ORDER BY 1, 2;
SELECT confmatchtype, confdeltype, confupdtype FROM pg_constraint
WHERE conrelid='public.parties'::regclass AND conname='parties_campaign_run_id_user_id_fkey';
SELECT indexname, indexdef FROM pg_indexes
WHERE schemaname='public' AND tablename IN ('campaign_runs','parties','characters')
ORDER BY indexname;
SELECT enumlabel FROM pg_enum WHERE enumtypid='public.campaign_run_status'::regtype
ORDER BY enumsortorder;
SELECT (SELECT count(*) FROM public.parties WHERE campaign_run_id IS NOT NULL),
       (SELECT count(*) FROM public.characters WHERE protagonist_ordinal IS NOT NULL),
       (SELECT count(*) FROM public.campaign_runs);
'@
    $after = Save-RpgManifest post $Database $File $reference
    Write-Host "Seis tablas originales $($after.historical.sha256)"
    Write-Host "Siete tablas completas $($after.complete.sha256)"
  }
  if ($trialOid -ne (Get-RpgTrialOid)) { throw 'La copia ha cambiado.' }
  Invoke-RpgC1Deploy $trial 'ensayo.json'
  npm.cmd run build:api
  Assert-RpgExit
}
```

Antes de continuar comprueba lo siguiente.

- La compilación de la API ha terminado correctamente y el historial contiene cuatro migraciones terminadas. El script `db:migrate:diff` compara `--from-config-datasource` con `--to-schema prisma/schema.prisma` sin base de sombra. Con `--exit-code`, solo 0 permite continuar. `Assert-RpgExit` interrumpe el bloque ante 1 (error) o 2 (diferencias).
- Las restricciones aparecen validadas. La FK compuesta de `parties` a `campaign_runs` indica `s|r|r` para `MATCH SIMPLE`, `ON DELETE RESTRICT` y `ON UPDATE RESTRICT`. La FK a `users` se mantiene.
- Los índices incluyen la unicidad parcial `parties_one_classic_per_user` para `campaign_run_id IS NULL`, la individual por partida y la clave `campaign_runs_user_creation_key_key`. Desaparece `parties_user_id_key`. Se mantienen la unicidad del protagonista vigente y la del slot. Comprueba también el ordinal único por grupo.
- Revisa los `CHECK` de ordinal, compañero, posición, oro, versión, perfil XP, textos, fingerprint, estado, desenlace y fechas. El enum muestra `ACTIVE`, `SUCCESSION_PENDING` y `ENDED`. La consulta final devuelve `0|0|0`.
- El modo `post` exige esas tres condiciones de datos y compara la proyección histórica con el fichero original, excluyendo solo `parties.campaign_run_id` y `characters.protagonist_ordinal`. `complete.sha256` incluye ambas columnas y añade `campaign_runs` al final. Las dos huellas corresponden a conjuntos distintos. Compara únicamente huellas del mismo conjunto.

### 6. Desplegar sobre la base habitual con confirmación explícita

**Solo después de la fusión y del ensayo correcto.** Mantén cerrados los escritores. Si ha cambiado la referencia, la conexión o el respaldo, detente y averigua el motivo antes de volver a empezar con una copia nueva.

```powershell
. {
  $env:POSTGRES_DB = 'rpg_web'
  Assert-RpgTarget 'rpg_web'
  $last = Save-RpgManifest pre rpg_web 'justo-antes.json' $reference
  $test = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $backupDir 'ensayo.json') | ConvertFrom-Json
  if (!$test.complete.sha256 -or $test.historical.sha256 -cne $last.historical.sha256 -or
      (Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash -cne $digest) {
    throw 'El ensayo o el respaldo no coincide.'
  }
  if ((Read-Host 'Escribe MIGRAR rpg_web para aplicar ahora la cuarta migración') -ceq 'MIGRAR rpg_web') {
    Invoke-RpgC1Deploy 'rpg_web' 'despues.json'
    $final = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $backupDir 'despues.json') | ConvertFrom-Json
    if ($test.complete.sha256 -cne $final.complete.sha256) { throw 'Difieren las siete tablas.' }
  } else {
    throw 'Operación cancelada.'
  }
}
```

Repite las comprobaciones del apartado 5 sobre esta salida. Conserva el respaldo y los manifiestos fuera del repositorio. La referencia de siete tablas en `despues.json` permite detectar cambios antes de volver a jugar. Para futuras lecturas de una base C1 con partidas ya creadas usa `Save-RpgManifest full rpg_web 'actual.json'` con un nombre de fichero nuevo.

### 7. Arrancar la API en la terminal 1

La copia temporal debe seguir disponible. Conserva abierta esta sesión durante las pruebas. Comprueba el destino habitual y arranca la compilación del paso 5. Copia el identificador de ensayo que aparece antes del arranque.

```powershell
. {
  Assert-RpgRevision
  Assert-RpgTarget 'rpg_web'
  Assert-RpgHistory 'rpg_web' 4
  $activityPath = Join-Path $backupDir 'actividad.json'
  $activityHash = (Get-FileHash -LiteralPath $activityPath -Algorithm SHA256).Hash
  Write-Host "Identificador para la terminal 2 = $tag"
  npm.cmd run start:api
}
```

### 8. Contrastar las lecturas en la terminal 2

Cuando NestJS esté escuchando, abre otra terminal de Windows PowerShell con la misma cuenta de Windows. Introduce el identificador del paso 7 para localizar el directorio exacto. La referencia de actividad se obtuvo con los escritores detenidos antes de aplicar C1. El intento expone `id` y `contentVersion`. La revisión numérica corresponde a `lastCombat.version` y a `version` del combate.

| Referencia de 7C   | GET de aventura activa | GET de combate activo |
| ------------------ | ---------------------: | --------------------: |
| Sin intento activo |                    204 |                   204 |
| Entre encuentros   |                    200 |                   204 |
| En combate         |                    200 |                   200 |

```powershell
. {
  $ErrorActionPreference = 'Stop'
  Set-StrictMode -Version 3.0
  $tag = Read-Host 'Identificador de ensayo de la terminal 1'
  if ($tag -cnotmatch '^[0-9a-f]{32}$') { throw 'Identificador de ensayo inválido.' }
  $backupDir = Join-Path $env:LOCALAPPDATA "RPG-C1-$tag"
  $activityPath = Join-Path $backupDir 'actividad.json'
  $activityHash = (Get-FileHash -LiteralPath $activityPath -Algorithm SHA256).Hash
  $before = Get-Content -Raw -Encoding utf8 -LiteralPath $activityPath | ConvertFrom-Json
  $okFile = Join-Path $backupDir 'http-ok.txt'
  if (Test-Path -LiteralPath $okFile) { throw 'Este ensayo ya tiene una comprobación HTTP.' }

  function Read-RpgHttp([string]$Path, [int]$Expected = 200) {
    $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:3000/api/$Path"
    $status = [int]$response.StatusCode
    if ($status -ne $Expected) { throw "$Path devolvió $status. Se esperaba $Expected." }
    Write-Host "$Path $status"
    return $response
  }

  $health = (Read-RpgHttp health).Content | ConvertFrom-Json
  $party = (Read-RpgHttp party).Content | ConvertFrom-Json
  if ($health.status -cne 'ok' -or $health.engine.name -cne '@rpg/engine' -or
      !$before.partyId -or $party.id -cne $before.partyId) { throw 'Revisa la API, el motor o la identidad del grupo.' }
  $adventures = (Read-RpgHttp adventures).Content | ConvertFrom-Json
  $catalog = (Read-RpgHttp campaigns).Content | ConvertFrom-Json
  if (!$adventures -or !($catalog | Where-Object { $_.campaignId -ceq 'last-bell' -and $_.contentVersion -ceq '1.0.0' })) {
    throw 'Revisa los catálogos de aventuras y campañas.'
  }
  $games = Read-RpgHttp campaign-runs
  if ($games.Content -notmatch '^\s*\[\s*\]\s*$' -or $games.Headers['Cache-Control'] -notmatch 'no-store') {
    throw 'El listado debe ser un array vacío sin caché.'
  }

  $run = $before.run
  if ($null -eq $run) {
    $null = Read-RpgHttp adventure-runs/active 204
    $null = Read-RpgHttp combats/active 204
  } else {
    $last = $run.combats[-1]
    $active = $last.status -ceq 'ACTIVE'
    $phase = if ($active) { 'IN_COMBAT' } else { 'BETWEEN_ENCOUNTERS' }
    $current = (Read-RpgHttp adventure-runs/active).Content | ConvertFrom-Json
    $saved = $current.lastCombat
    if ($current.id -cne $run.id -or $current.adventureId -cne $run.adventureId -or
        $current.contentVersion -cne $run.contentVersion -or $current.status -cne $run.status -or
        $current.runPhase -cne $phase -or $null -ne $current.finishedAt -or
        $saved.id -cne $last.id -or $saved.status -cne $last.status -or $saved.version -ne $last.version -or
        $saved.encounterId -cne $last.encounterId -or $saved.encounterIndex -ne $last.encounterIndex) {
      throw 'El intento o el último encuentro no coinciden con la referencia de 7C.'
    }
    if ($active) {
      $combat = (Read-RpgHttp combats/active).Content | ConvertFrom-Json
      if ($current.activeCombatId -cne $last.id -or $null -ne $current.nextEncounter -or
          $combat.combatId -cne $last.id -or $combat.adventureRunId -cne $run.id -or
          $combat.adventureId -cne $run.adventureId -or $combat.version -ne $last.version -or
          $combat.status -cne $last.status -or $combat.runPhase -cne $phase -or !$combat.isLastCombat -or
          $combat.encounter.id -cne $last.encounterId -or $combat.encounterIndex -ne $last.encounterIndex -or
          $combat.state.phase -cne $last.phase -or $null -ne $combat.state.outcome) {
        throw 'El combate activo, su versión o su vinculación difieren de la referencia de 7C.'
      }
    } else {
      if ($null -ne $current.activeCombatId -or $current.nextEncounter.id -cne 'goblin-chief') {
        throw 'Se esperaba la transición al jefe sin combate activo.'
      }
      $null = Read-RpgHttp combats/active 204
    }
  }
  "$tag $activityHash" | Set-Content -LiteralPath $okFile -Encoding ascii
  Write-Host 'Comprobaciones HTTP correctas. Vuelve a la terminal 1.'
}
```

### 9. Detener la API y retirar solo la copia en la terminal 1

Solo si el paso 8 terminó correctamente, vuelve a la **terminal 1**, detén la API con **Ctrl+C** y espera a recuperar el prompt. No cierres la terminal. Esta sesión conserva `$trial`, `$trialOid`, `$tag`, `$backupDir` y las funciones auxiliares. Si pierdes la sesión o falta la confirmación, conserva la copia para revisión.

```powershell
. {
  $ok = Get-Content -Raw -LiteralPath (Join-Path $backupDir 'http-ok.txt')
  if ($ok.Trim() -cne "$tag $activityHash" -or
      (Get-FileHash -LiteralPath $activityPath -Algorithm SHA256).Hash -cne $activityHash) {
    throw 'Falta la confirmación HTTP de este ensayo.'
  }
  Assert-RpgTarget 'rpg_web'
  $env:POSTGRES_DB = $trial
  try {
    Assert-RpgTarget $trial
    if (!$trialOid -or (Get-RpgTrialOid) -cne $trialOid) { throw 'Copia no identificada.' }
    & dropdb.exe @pg --maintenance-db=postgres $trial
    Assert-RpgExit
    $remaining = @(Read-RpgSql postgres 'SELECT datname FROM pg_database')
    if ($remaining -ccontains $trial) { throw 'Todavía existe la copia.' }
  } finally {
    $env:POSTGRES_DB = 'rpg_web'
  }
}
```

Al cerrar las terminales se descartan sus variables de proceso. Conserva los manifiestos y el respaldo en privado.

### Si falla una comprobación

Si falla el ensayo, la compilación, el despliegue, la identificación o una comprobación HTTP, **omite el paso 9**. Detén la API si llegó a arrancar. Deja parados los escritores y conserva el respaldo, el SQL, el commit, los manifiestos, `actividad.json` y la copia temporal. Comprueba el destino, el estado de `_prisma_migrations`, los catálogos y las primeras PK cuyas huellas difieran. Separa un fallo de conexión de un error al aplicar SQL o de un cambio de datos. Para investigar una restauración usa otra base vacía identificada y revisa el resultado antes de decidir una reparación.

No continúes con errores, no apliques `migrate dev`, `db push`, un reset o una restauración automática sobre `rpg_web`. No borres migraciones ni resuelvas manualmente el historial sin diagnosticarlo. Una vez creadas campañas, volver al modelo anterior con `UNIQUE(user_id)` puede ser incompatible con los grupos ya guardados.
