# Hito 7C · Progresión de personajes

Al ganar tres veces **La guarida de los goblins** desde el grupo inicial, cada participante acumula 300 XP y alcanza el nivel 2. La cuarta victoria lleva su saldo a 400 XP y conserva los máximos alcanzados. Un personaje que se haya incorporado más tarde puede seguir en nivel 1. Cada ficha progresa según su propia experiencia.

La mejora se confirma junto con la [recompensa](adventure-rewards.md). Las aventuras y entrenamientos nuevos usan la ficha actualizada. Un intento en curso conserva el nivel, los HP y los recursos con los que empezó.

## Qué determina el nivel

Los protagonistas de [campaña](campaign-runs.md#catálogo-y-ficha-inicial) empiezan en nivel 1 con 0 XP y las mismas reglas `xp-v1`. Cada ficha tiene progreso propio. En C1, las recompensas de aventura y los comandos administrativos de progresión se aplican exclusivamente a los grupos clásicos.

El **nivel objetivo** se deduce de la experiencia acumulada. El **nivel aplicado** es `characters.level` y determina las capacidades disponibles. La curva jugable tiene dos umbrales, 0 y 300 XP. Subir conserva todos los XP. Ni siquiera 900 XP habilitan un nivel adicional en esta versión.

| Nivel aplicado |        XP | Objetivo | Estado y efecto                              |
| -------------- | --------: | -------: | -------------------------------------------- |
| 1              |     0–299 |        1 | Faltan entre 300 y 1 XP.                     |
| 1              | 300 o más |        2 | Mejora pendiente en una ficha anterior a 7C. |
| 2              | 300 o más |        2 | Límite actual. La XP sigue acumulándose.     |
| 2              |     0–299 |        1 | Inconsistencia. Se rechaza la operación.     |

```mermaid
flowchart TD
    XP["XP acumulada"] --> T{"¿Al menos 300 XP?"}
    T -->|Sí| H["Objetivo 2"]
    T -->|No| L["Objetivo 1"]
    H --> A{"Nivel aplicado"}
    L --> B{"Nivel aplicado"}
    A -->|1| P["Pendiente de aplicar"]
    A -->|2| C["Conservar máximos"]
    B -->|1| N["Seguir acumulando"]
    B -->|2| X["Rechazar la incoherencia"]
    P -->|Cierre premiado o regularización| U["Aplicar nivel 2 y aumentar HP una vez"]
```

El cálculo comprueba el estado previo **antes** de añadir la XP de una victoria. Así, una ficha de nivel 2 con 250 XP sigue siendo inválida aunque la recompensa fuese a elevar su saldo a 350. En nivel 1, tanto el salto de 250 a 350 como el de 400 pendientes a 500 aplican la mejora una vez.

### HP y espacios de conjuro

El modificador usa `floor((constitución - 10) / 2)`, igual que en el [motor de combate](combat-engine.md). Se suma `max(1, incremento fijo + modificador)` al **máximo persistido**. El cálculo respeta así cualquier máximo inicial válido. Las cifras del [seed](../apps/api/prisma/development-data.ts) se comprobaron también en una instalación limpia.

| Personaje | Clase     | Constitución | Modificador | Fijo | Aumento | HP máximos antes → después | Espacios antes → después |
| --------- | --------- | -----------: | ----------: | ---: | ------: | -------------------------: | -----------------------: |
| Dario     | `fighter` |           14 |          +2 |    6 |      +8 |                    12 → 20 |                  Ninguno |
| Lyra      | `cleric`  |           14 |          +2 |    5 |      +7 |                    10 → 17 |                    2 → 3 |
| Aldren    | `wizard`  |           14 |          +2 |    4 |      +6 |                     8 → 14 |                    2 → 3 |

Todos los espacios son de primer nivel (`spell_slot_1`). El nivel 2 mantiene la competencia en +2. Permanecen iguales los seis atributos, sus modificadores, la CA, los ataques, la CD, el daño, la iniciativa, las habilidades, sus costes y la economía de acciones. Se aplazan los conjuros de segundo nivel, las mejoras de atributos, las elecciones de clase y las demás reglas de niveles superiores.

## Responsabilidades y API del motor

```mermaid
flowchart LR
    CLI["Comandos locales"] --> R["Regularización"]
    API["NestJS"] --> V["Cierre de aventura"]
    API --> F["Factoría y consulta del grupo"]
    R --> P["Plan de progresión"]
    V --> P
    P --> E["@rpg/engine"]
    F --> E
    R --> DB["Prisma y PostgreSQL"]
    V --> DB
    API --> DB
```

El [dominio de progresión](../packages/engine/src/progression/progression.ts) se importa por la [API pública](../packages/engine/src/index.ts) de `@rpg/engine`. Las funciones devuelven resultados inmutables y deterministas, sin dados ni acceso a datos externos.

| Operación                                     | Resultado                                                                                                                                               |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getLevelProgress(experience, appliedLevel?)` | Calcula `targetLevel`, el límite y el progreso. Al omitir el nivel aplicado usa el objetivo como referencia.                                            |
| `calculateLevelUp(input)`                     | A partir de `classId`, `level`, `experience` resultante, `maxHp` y `constitution` devuelve `previousLevel`, `level`, `deltaMaxHp`, `maxHp` y `changed`. |
| `getClassResources(classId, level)`           | Devuelve las capacidades máximas por identificador de recurso. Para el guerrero devuelve `{}`.                                                          |

NestJS valida propiedad y estado, obtiene los saldos protegidos y aplica el [plan de cada personaje](../apps/api/src/modules/progression/characters.ts). PostgreSQL conserva `experience`, `level` y `max_hp` en `characters`. El progreso y las capacidades se calculan al consultarlos. C1 añade la cuarta migración y mantiene la restricción de niveles 1–20.

La XP y el oro admiten enteros entre 0 y 2 147 483 647 (`INTEGER`). Constitución y HP máximos admiten 1–32 767 (`SMALLINT` positivo). Se validan operandos y resultados antes de persistirlos. Un `ProgressionError` distingue el estado incoherente (`PROGRESSION_STATE_INCONSISTENT`), la clase o el nivel superior sin implementar (`UNSUPPORTED_PROGRESSION_CLASS`, `UNSUPPORTED_PROGRESSION_LEVEL`) y el desbordamiento (`PROGRESSION_VALUE_OVERFLOW`). La API traduce los errores internos de progresión a 500 controlado. Una incoherencia requiere diagnóstico y revisión de los datos.

## Victoria y transacción

Solo la victoria final de `goblin-hideout` `1.1.0` concede 25 de oro al grupo y 100 XP **a cada participante original**, incluidos quienes acaban a 0 HP. Una reserva que no participó queda fuera. La victoria intermedia, la derrota, el abandono, el entrenamiento `1.0.0` y la guarida histórica `1.0.0` mantienen los saldos y niveles.

[`encounterResult`](../apps/api/src/modules/adventures/adventure-state.ts) decide la elegibilidad según la definición fijada al iniciar. [`finishEncounter`](../apps/api/src/modules/adventures/run-persistence.ts) unifica la decisión del jugador y una posible victoria automática al crear o continuar. El diagrama muestra la ruta de una acción final.

```mermaid
sequenceDiagram
    participant UI as Angular
    participant API as NestJS
    participant DB as PostgreSQL
    participant E as Motor
    UI->>API: Acción con expectedVersion
    API->>E: Resolver el turno
    E-->>API: Victoria final y eventos
    API->>DB: BEGIN ReadCommitted
    API->>DB: Bloquear grupo e intento y releer revisión
    API->>DB: Guardar combate y cerrar intento
    API->>DB: Bloquear destinatarios por UUID y leer saldos
    API->>E: Calcular mejoras individuales
    E-->>API: Nivel y HP resultantes
    API->>DB: Insertar recibo e incrementar oro
    loop Cada participante
        API->>DB: Actualizar XP y mejoras en una fila
    end
    API->>DB: Releer saldos, fichas, intento y recibo
    alt Comprobaciones correctas
        API->>DB: COMMIT
        API-->>UI: Resultado confirmado
    else Fallo o discrepancia
        API->>DB: ROLLBACK
        API-->>UI: Error controlado
    end
```

[`grantReward`](../apps/api/src/modules/rewards/reward.repository.ts) comprueba la igualdad entre participantes del primer snapshot, destinatarios únicos del recibo y personajes bloqueados de la party. Verifica también sus clases. El recibo de 7B mantiene su PK por intento, oro, fecha y `experience_grants` con `schemaVersion: 1`. Conserva los nombres de entonces. Una segunda inserción para el mismo intento falla.

Cada actualización individual debe afectar exactamente a una fila. El incremento protegido de XP incluye nivel y máximo de HP en la misma sentencia solo cuando cambian. Las comprobaciones finales utilizan el mismo cliente transaccional. Un fallo incluso después de actualizar a otro personaje revierte combate, intento, recibo, oro y todas las mejoras de esa operación.

### Bloqueos y creaciones concurrentes

El orden relativo es **Party → AdventureRun → Combat → Characters por UUID ascendente**. Las escrituras coordinadas usan `ReadCommitted`. Las lecturas relacionadas usan `RepeatableRead`. Las consultas SQL con parámetros bloquean únicamente las filas necesarias.

| Operación                                                | Protección                                                                                                          |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Turno ordinario, victoria intermedia, derrota o abandono | Intento y escritura del combate si corresponde.                                                                     |
| Continuación ordinaria                                   | Intento e inserción del nuevo combate.                                                                              |
| Creación ordinaria                                       | Grupo, relectura de participantes e inserción del intento y combate.                                                |
| Cierre premiado                                          | Grupo antes del intento y combate, después los destinatarios. También al abrir un encuentro con victoria inmediata. |
| Regularización                                           | Grupo y personajes, incluidas reservas.                                                                             |

[`CombatRepository.create`](../apps/api/src/modules/combat/combat.repository.ts) vuelve a comprobar el número de intentos y relee las fichas activas **después de obtener Party**. Compara identidad, posición, nombre, clase, nivel, HP máximos y atributos con la entrada que produjo el candidato. Comprueba también la coherencia de la XP. Un cambio de saldo que conserve los datos de construcción no invalida por sí solo la iniciativa.

```mermaid
sequenceDiagram
    participant C as Creación
    participant DB as PostgreSQL
    participant R as Regularización
    C->>DB: Leer ficha de nivel 1
    C->>C: Preparar combate e iniciativa
    R->>DB: Bloquear Party y Characters
    C->>DB: Pedir Party y esperar
    R->>DB: Guardar nivel 2 y confirmar
    DB-->>C: Bloqueo disponible
    C->>DB: Releer entradas de la factoría
    DB-->>C: Nivel 2 y nuevo máximo
    C->>DB: Descartar candidato sin insertar
    Note over C: 409 ADVENTURE_STATE_CONFLICT
```

Ambas entradas, `POST /api/adventure-runs` y `POST /api/combats`, usan esta comprobación. La comparación evita volver a tirar los dados. Si gana primero la creación, el intento de nivel 1 es legítimo y puede continuar. Dos cierres de la misma revisión compiten por un solo resultado. Una orden obsoleta devuelve 409 y exige consultar el estado confirmado. Dos regularizaciones o una victoria y una regularización releen el nivel bajo bloqueo y evitan una segunda mejora.

## Aventuras iniciadas antes de la subida

El [flujo de encuentros](adventure-flow.md) conserva `schemaVersion: 1`. Se validan las fases estables `AWAITING_ACTION` y `FINISHED`, el resultado y los límites de HP y recursos. Las claves y los máximos de los recursos del jugador corresponden a su clase y nivel **en el snapshot**. Un lanzador histórico de nivel 1 con tres espacios se rechaza.

Mientras el intento esté activo, el UUID y la clase deben seguir correspondiendo a la party propietaria. Entre encuentros se comprueba la continuidad de los participantes, sus niveles, atributos y HP máximos. La ficha permanente puede haber mejorado desde la apertura. Al abandonar durante un combate se conserva el último snapshot estable. Los intentos cerrados siguen consultables aunque cambie la composición actual.

Por ejemplo, Aldren puede tener ahora 14 HP máximos y tres espacios en `/party` y haber acabado la patrulla anterior con 0 de 8 HP y 0 de 2 espacios. [`transitionParty`](../packages/engine/src/adventure/encounter-transition.ts) lo lleva al jefe con 1 de 8 HP y 0 de 2 espacios. Mantiene los HP positivos de sus aliados y elimina los efectos temporales. Una victoria premiada usa la ficha permanente protegida para añadir XP. La siguiente aventura empieza a plena capacidad según [`CombatantFactory`](../apps/api/src/modules/combat/combatant.factory.ts), antes de las tiradas y del posible daño automático.

## Regularización y despliegue local

Los comandos de [progresión](../apps/api/prisma/progression.ts) se ejecutan desde la raíz con PostgreSQL local y `NODE_ENV=development`. Compilan el motor y generan el cliente Prisma. El arranque, el seed, las consultas HTTP y la generación del cliente dejan las mejoras pendientes intactas. En C1 la selección inicial exige `campaign_run_id IS NULL`. La regularización vuelve a comprobar ese ámbito al bloquear y releer el grupo. La actualización comprueba también dueño, grupo y ordinal nulo. Una ficha de campaña queda excluida aunque su cuenta tenga fichas clásicas pendientes.

### 1. Preparar una copia y comprobar el destino

1. Parte de una base con el esquema de C1. Si conserva las tres migraciones de 7C, consulta primero la [guía de actualización](campaign-runs.md#protección-de-datos-y-huellas-sha-256). Antes de regularizar una base ya migrada, crea un respaldo privado fuera del repositorio con `pg_dump -Fc`. Verifica el archivo con `pg_restore --list`, restaura en una base temporal independiente y contrasta claves, recuentos, saldos y huellas de las siete tablas.
2. Usa el entorno `POSTGRES_*` del proceso para seleccionar la copia. Las variables del proceso prevalecen sobre el `.env` raíz. Verifica servidor, puerto, usuario y base efectivos. Ejecuta `npm run db:check`, `npm run db:migrate:status` y `npm run db:migrate:diff`. La regularización es independiente del seed y de las migraciones.
3. Ejecuta `npm run progression:check`. La [inspección](../apps/api/src/modules/progression/reconciliation.ts) usa una transacción de solo lectura y muestra un resumen con `"scope": "classic"` y una línea JSON por personaje clásico, incluidas las reservas. Revisa `database`, `partyId`, `id`, `level`, `experience`, `targetLevel`, `maxHp`, `deltaMaxHp` y `status`.

| Estado         | Interpretación                                                                 |
| -------------- | ------------------------------------------------------------------------------ |
| `OK`           | Ficha coherente con la progresión ya aplicada.                                 |
| `PENDING`      | Mejora calculable. Se conserva la XP.                                          |
| `INCONSISTENT` | Se informa el código de error y se requiere revisión antes de aplicar cambios. |

`progression:check` termina con código 0 si los datos son válidos, aunque haya pendientes, 2 ante inconsistencias y 1 si falla la ejecución.

### 2. Aplicar explícitamente y verificar

La confirmación `PROGRESSION_CONFIRM_DATABASE` se lee del entorno del proceso antes de cargar el `.env` raíz. Debe coincidir exactamente con `current_database()`. Se contrasta al iniciar la operación y dentro de cada transacción de escritura. Si falta o no coincide, se rechaza la operación. La coincidencia del nombre no sustituye la comprobación previa del servidor.

Este ejemplo de PowerShell supone que `rpg_c1_copia` es la copia local ya restaurada y verificada. Ajusta ambos nombres al destino comprobado. Usa una terminal dedicada.

```powershell
$env:POSTGRES_DB = 'rpg_c1_copia'
npm run progression:check
if ($LASTEXITCODE -ne 0) { throw 'Revisa el diagnóstico antes de continuar.' }
```

Después de revisar los resultados, aplica la regularización y repítela para verificar que la segunda ejecución informa `updated: 0`.

```powershell
$env:PROGRESSION_CONFIRM_DATABASE = 'rpg_c1_copia'
try {
  npm run progression:reconcile
  if ($LASTEXITCODE -ne 0) { throw 'Revisa los grupos ya confirmados.' }
  npm run progression:check
  if ($LASTEXITCODE -ne 0) { throw 'Revisa las inconsistencias.' }
  npm run progression:reconcile
  if ($LASTEXITCODE -ne 0) { throw 'Falló la prueba de idempotencia.' }
} finally {
  Remove-Item -LiteralPath Env:PROGRESSION_CONFIRM_DATABASE
}
```

```mermaid
flowchart TD
    Check["Diagnóstico de solo lectura"] --> Match{"¿Destino confirmado?"}
    Match -->|No| Stop["Salir sin escribir"]
    Match -->|Sí| Group{"¿Quedan grupos por revisar?"}
    Group -->|No| Summary["Resumen y comprobación final"]
    Group -->|Sí| Lock["Bloquear grupo y personajes por UUID"]
    Lock --> Plan["Releer y calcular con cero XP nuevas"]
    Plan --> Valid{"¿Datos coherentes?"}
    Valid -->|No| Abort["Revertir este grupo e informar de los anteriores"]
    Valid -->|Sí| Apply["Actualizar solo pendientes y verificar filas"]
    Apply -->|Error| Abort
    Apply -->|Confirmar| Group
```

El comando omite grupos completamente correctos y procesa los demás por UUID. Cada grupo tiene **su propia transacción**. El resultado distingue `updatedIds` y `skippedIds`. Si una party falla, se detiene y enumera en `committed` las ya confirmadas. La salida de `progression:reconcile` es 0 al completar, 2 por error de progresión y 1 por fallo de ejecución o destino sin confirmar.

Comprueba que `pending` e `inconsistent` son cero y que otra pasada conserva las huellas, incluidos los `updated_at` de filas sin cambios. La regularización solo aplica los niveles y HP pendientes, con la fecha de modificación correspondiente. Conserva XP, oro, atributos, posiciones, aventuras, revisiones, snapshots y recibos. Tras verificar la copia, aplica el procedimiento únicamente en el destino autorizado y activa la versión con `npm run dev` en desarrollo.

## Consulta del grupo y presentación

[`GET /api/party`](api.md) devuelve `Cache-Control: no-store` y conserva identidad, composición, atributos y saldos de la party del usuario de desarrollo. Cada personaje añade `progression` y `resourceLimits`. Este fragmento muestra a Lyra después de su cuarta victoria.

```json
{
  "name": "Lyra",
  "classId": "cleric",
  "level": 2,
  "experience": 400,
  "maxHp": 17,
  "progression": {
    "levelCap": 2,
    "isAtLevelCap": true,
    "currentLevelExperience": 300,
    "nextLevelExperience": null,
    "experienceToNextLevel": null
  },
  "resourceLimits": { "spell_slot_1": 3 }
}
```

`currentLevelExperience` es el umbral inicial del nivel aplicado. Con nivel 1 y 200 XP vale 0, `nextLevelExperience` vale 300 y `experienceToNextLevel` vale 100. Con 400 XP pendientes, ese último campo vale 0 y se sigue mostrando el nivel 1 con sus capacidades. En el límite jugable, los dos campos del siguiente nivel valen `null`.

```mermaid
flowchart LR
    PG["PostgreSQL"] --> Q["PartyService"]
    Q --> M["PartyMapper"]
    E["Progreso y capacidades del motor"] --> M
    M --> HTTP["GET /api/party"]
    HTTP --> A["PartyApiService valida la respuesta"]
    A --> S["PartyStore de la página"]
    S --> T["Fichas activas y reservas"]
    S --> R["Error y reintento"]
```

Cada activación de `/party` crea un [`PartyStore`](../apps/web/src/app/features/party/state/party.store.ts) y consulta el servidor. F5 vuelve a cargar la ruta. Al restaurar un documento desde el historial, `pageshow` con `persisted` cancela la petición anterior y actualiza los datos. [`PartyApiService`](../apps/web/src/app/features/party/data-access/party-api.service.ts) comprueba saldos, identificadores, capacidades y coherencia de los umbrales. Una respuesta inválida o un fallo de red retira las fichas y permite reintentar la consulta.

La barra accesible usa los límites recibidos. Al alcanzar un umbral pendiente aparece «Subida de nivel pendiente». En el máximo se muestra «Nivel máximo disponible alcanzado» y se indica que la experiencia sigue acumulándose. La ficha muestra capacidades a plena recuperación. El combate y la vista entre encuentros muestran los recursos disponibles en ese intento.

El resultado de la aventura sigue mostrando el recibo histórico. Angular consulta los saldos actuales al volver al grupo. Ante una respuesta perdida, recupera el recurso por GET y evita repetir la acción o sumar XP localmente.

## Comprobaciones

- `npm run test:engine` comprueba [progresión](../packages/engine/tests/progression.spec.ts), límites numéricos, inmutabilidad, repetición y [combate de ambos niveles](../packages/engine/tests/progression-combat.spec.ts), incluidos el tercer espacio, el rechazo del cuarto uso y la continuidad tras serializar.
- `npm test` incluye las pruebas del motor, la API y Angular. Comprueba también `npm run lint`, `npm run format:check`, `npm run build` y `git diff --check`.
- `npm run test:db` requiere una base temporal local ya migrada y verificada. Las [pruebas de progresión](../apps/api/test/progression.db-spec.ts) ejercitan grupos mixtos, reservas, recibos anteriores, entrenamiento y regularización repetida. Un resultado determinista de apertura simula una victoria automática que el catálogo actual no produce por sí solo. La persistencia se ejecuta en PostgreSQL.
- Las [pruebas de aventuras](../apps/api/test/adventure.db-spec.ts) regularizan personajes de 400 XP durante `IN_COMBAT` y `BETWEEN_ENCOUNTERS`. Comparan revisiones y huellas, recuperan la partida, completan la aventura con desgaste y verifican el nivel 2 en el siguiente intento.
- Las [carreras](../apps/api/test/reward-concurrency.db-spec.ts) usan conexiones independientes, `pg_blocking_pids` y `NOWAIT`. Los [fallos inyectados](../apps/api/test/reward-rollback.db-spec.ts) incluyen anomalías de cardinalidad, desbordamientos, fallos parciales y errores en la relectura final.
- Para verificar la integración en el navegador, usa una copia aislada con un grupo inicial. Completa tres guaridas, comprueba los 300 XP y los máximos en `/party`, recarga y abre un entrenamiento. Tras la cuarta victoria comprueba que la XP alcanza 400, los máximos siguen iguales y el primer recibo se conserva.

## Balance de la guarida 1.1.0

`npm run progression:simulate` ejecuta el [simulador](../apps/api/test/simulate-progression.ts) en memoria desde la raíz. `npm run --silent progression:simulate` facilita procesar el JSON. La herramienta usa el seed, `ContentService`, `CombatantFactory` y las operaciones públicas del motor, incluida `transitionParty`. El nivel 2 se obtiene aplicando la progresión al mismo grupo. No se conecta a PostgreSQL. Las simulaciones se contabilizan aparte de Vitest.

Se reprodujo la estrategia de [7A](adventure-flow.md). Entre las acciones legales, Lyra cura al aliado con menos HP de los que están a media vida o menos si dispone de espacios. Aldren lanza Explosión arcana cuando puede alcanzar a dos enemigos. Los ataques individuales priorizan al rival con menos HP y respetan el orden del menú en caso de empate.

Las cuatro series usan xorshift32 con desplazamientos 13, 17 y 5. La semilla para el intento `i` es `(0x71a1 + i * 0x9e3779b9) mod 2^32`, con `i` de 0 a 299. El dado se obtiene con `floor(uint32 * caras / 2^32) + 1`. Cada aventura comparte la secuencia entre patrulla y jefe. Las parejas de nivel 1 y 2 parten de la misma semilla, aunque sus decisiones y duración pueden consumir cantidades diferentes de tiradas.

### Resultados generales

Se obtuvieron **1 200 intentos válidos y 0 errores**. Cada fila tiene 300 intentos. La aventura completa cuenta una vez y suma las rondas iniciadas en los encuentros disputados. Una derrota en la patrulla termina el intento y aporta sus propias rondas y saldos finales. Las estadísticas específicas del jefe solo cuentan a quienes llegaron. El escenario de jefe aislado siempre parte del grupo intacto.

| Escenario    | Nivel | Victorias |   Éxito | Derrotas en patrulla | Llegan al jefe | Derrotas ante el jefe | Decisiones |
| ------------ | ----: | --------: | ------: | -------------------: | -------------: | --------------------: | ---------: |
| Aventura     |     1 |       289 | 96,33 % |                    1 |            299 |                    10 |      3 397 |
| Aventura     |     2 |       300 |   100 % |                    0 |            300 |                     0 |      3 255 |
| Jefe aislado |     1 |       295 | 98,33 % |                    — |            300 |                     5 |      2 099 |
| Jefe aislado |     2 |       300 |   100 % |                    — |            300 |                     0 |      1 987 |

En la aventura completa la patrulla duró de media 1,97 rondas en nivel 1 y 1,72 en nivel 2, con mediana 2 en ambos. El jefe duró 3,37 rondas entre los 299 grupos de nivel 1 y 2,79 entre los 300 de nivel 2, con mediana 3 en ambos.

### Duración y desgaste

Las columnas de rondas y HP muestran **media / mediana**. El porcentaje medio usa los HP finales del grupo completo sobre 30 posibles en nivel 1 o 51 en nivel 2. Los caídos son personajes a 0 HP al terminar el último encuentro disputado. Los espacios usados y disponibles son totales de la muestra, con cuatro espacios iniciales por intento en nivel 1 y seis en nivel 2.

| Escenario    | Nivel |   Rondas | HP finales | HP medio restante | Caídos | Intentos con caídos | Espacios usados / disponibles |
| ------------ | ----: | -------: | ---------: | ----------------: | -----: | ------------------: | ----------------------------: |
| Aventura     |     1 | 5,33 / 5 | 20,82 / 22 |           69,40 % |    238 |                 177 |                     763 / 437 |
| Aventura     |     2 | 4,51 / 4 | 43,89 / 46 |           86,05 % |     61 |                  60 |                     855 / 945 |
| Jefe aislado |     1 | 3,12 / 3 | 23,93 / 24 |           79,76 % |    151 |                 130 |                     453 / 747 |
| Jefe aislado |     2 | 2,62 / 2 | 45,11 / 46 |           88,46 % |     33 |                  33 |                   466 / 1 334 |

### Solo victorias

| Escenario    | Nivel | Muestra |   Rondas | HP finales | HP medio restante | Caídos | Victorias con caídos | Espacios usados / disponibles |
| ------------ | ----: | ------: | -------: | ---------: | ----------------: | -----: | -------------------: | ----------------------------: |
| Aventura     |     1 |     289 | 5,29 / 5 | 21,61 / 22 |           72,04 % |    205 |                  166 |                     748 / 408 |
| Aventura     |     2 |     300 | 4,51 / 4 | 43,89 / 46 |           86,05 % |     61 |                   60 |                     855 / 945 |
| Jefe aislado |     1 |     295 | 3,06 / 3 | 24,33 / 24 |           81,11 % |    136 |                  125 |                     446 / 734 |
| Jefe aislado |     2 |     300 | 2,62 / 2 | 45,11 / 46 |           88,46 % |     33 |                   33 |                   466 / 1 334 |

El nivel 1 reprodujo exactamente las 289 victorias completas y las 295 ante el jefe de 7A. Con esta estrategia el nivel 2 superó las dos series sin derrotas y terminó la aventura con un 86,05 % de HP medio restante. Aun así, 60 de los 300 intentos completos acabaron con algún caído. El resultado sugiere que conviene diseñar retos posteriores para el grupo mejorado. La muestra representa una estrategia concreta y el contenido de la guarida se mantiene intacto.

## Límites y evolución

El recibo registra la concesión económica. **No hay auditoría histórica de las subidas** que permita atribuir con certeza un cambio de nivel a una victoria concreta. Tampoco se reconstruye la XP sumando recibos. La regularización se basa en los valores permanentes actuales.

Para habilitar los niveles 3–20 habrá que ampliar la curva, las capacidades y las mejoras por clase, definir cómo aplicar varios niveles pendientes y probar la compatibilidad con los perfiles históricos. Cada ampliación deberá comprobar también los límites de almacenamiento, la transición entre encuentros y el balance. El hito actual termina en nivel 2.
