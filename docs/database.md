# Persistencia en PostgreSQL

PostgreSQL 17.12 guarda el estado de la partida. La API NestJS accede a él mediante Prisma 7.10.0 y el adaptador `PrismaPg`. El [inicio rápido](../README.md#inicio-rápido) explica cómo preparar el entorno local. Ejecuta los comandos de esta guía desde la raíz.

> **Actualización de 7C a C1.** Mantén la base habitual `rpg_web` con tres migraciones hasta seguir la [guía de migración manual](campaign-runs.md#migración-manual-de-rpg_web-después-de-fusionar-c1-en-main). Para probar C1 selecciona una base temporal independiente mediante `POSTGRES_DB` en el proceso y comprueba la conexión efectiva antes de migrar o arrancar la API.

## Modelo relacional

El [esquema Prisma](../apps/api/prisma/schema.prisma) usa modelos en singular y propiedades en camelCase. El diagrama muestra las claves y los campos principales con sus nombres en PostgreSQL. Prisma Migrate registra su historial en `_prisma_migrations`, aparte de las siete tablas de dominio.

```mermaid
erDiagram
    users ||--o{ parties : posee
    users ||--o{ campaign_runs : guarda
    campaign_runs |o--o| parties : vincula
    parties ||--o{ characters : agrupa
    parties ||--o{ adventure_runs : inicia
    adventure_runs ||--o{ combats : contiene
    adventure_runs ||--o| adventure_rewards : genera

    adventure_rewards {
        uuid adventure_run_id PK, FK
        integer gold
        jsonb experience_grants
        timestamptz granted_at
    }

    users {
        uuid id PK
        varchar username UK
    }
    campaign_runs {
        uuid id PK
        uuid user_id FK
        text campaign_id
        text content_version
        text ruleset_version
        text progression_mode
        campaign_run_status status
        integer version
    }
    parties {
        uuid id PK
        uuid user_id FK
        uuid campaign_run_id FK, UK
        varchar name
        integer gold
    }
    characters {
        uuid id PK
        uuid party_id FK
        varchar class_id
        varchar companion_id
        boolean is_protagonist
        integer protagonist_ordinal
        smallint party_slot
    }
    adventure_runs {
        uuid id PK
        uuid party_id FK
        varchar adventure_id
        varchar content_version
        adventure_run_status status
    }
    combats {
        uuid id PK
        uuid adventure_run_id FK
        varchar encounter_id
        smallint encounter_index
        combat_status status
        jsonb snapshot
        integer version
    }
```

- **`users`** identifica al jugador mediante un `username` único. La autenticación queda para el Hito 8.
- **`campaign_runs`** identifica cada [partida de campaña](campaign-runs.md), fija contenido y reglas y conserva estado, desenlace, revisión y datos de idempotencia. `UNIQUE(user_id, creation_key)` permite distinguir entre un reintento y otra partida del mismo guion.
- **`parties`** admite como máximo un grupo clásico por usuario y un grupo por partida. `campaign_run_id` es único y opcional. La FK compuesta `(campaign_run_id, user_id)` garantiza el mismo dueño que en la partida. El oro pertenece al grupo clásico.
- **`characters`** guarda la identidad, el nivel, la experiencia, los seis atributos y los HP máximos de cada personaje. `UNIQUE (party_id, party_slot)` evita repetir posiciones activas y `UNIQUE (party_id, companion_id)` impide reclutar dos veces al mismo compañero. PostgreSQL admite varios `NULL` en ambos índices. Así caben varios personajes en reserva y varios sin identificador de compañero. El ordinal de protagonista es único dentro del grupo cuando está presente. Dario y las demás fichas clásicas lo mantienen a `NULL`.
- **`adventure_runs`** registra cada intento de un grupo, la versión del contenido y sus fechas. El estado inicial es `ACTIVE`. Los intentos terminados conservan su resultado `COMPLETED`, `FAILED` o `ABANDONED`.
- **`combats`** conserva los encuentros de cada intento. Pasa de `ACTIVE` a `VICTORY`, `DEFEAT` o `ABANDONED`. La clave única `(adventure_run_id, encounter_index)` permite ordenar los encuentros sin duplicar la posición actual en la aventura.
- **`adventure_rewards`** guarda el recibo de cada [victoria recompensable](adventure-rewards.md). La PK comparte el UUID del intento mediante FK con `ON DELETE RESTRICT`.

PostgreSQL genera las demás PK con `gen_random_uuid()`. Las claves foráneas obligatorias usan `ON DELETE RESTRICT` para proteger el historial. Las fechas son `timestamptz(3)`. El cliente de la API abre sus conexiones en UTC para que PrismaPg devuelva el instante almacenado sin el desfase de la zona local. La creación y el inicio tienen `now()` como valor predeterminado. Al crear una campaña la API proporciona el mismo instante para `created_at` y `updated_at`. Prisma gestiona `updated_at` mediante `@updatedAt`, por lo que las escrituras SQL directas deben aportar ese valor.

Los índices ordinarios sobre `parties.user_id` y `adventure_runs.party_id` cubren la búsqueda por propietario y el historial de intentos. El índice de `campaign_runs` ordena por usuario, fecha de creación e ID, los dos últimos descendentes.

## Contenido y estado del combate

Las [definiciones de entrenamiento](../apps/api/src/modules/content/training.ts) viven en TypeScript. La partida referencia su contenido mediante `class_id`, `adventure_id` y `encounter_id`. La API crea un combatiente temporal por personaje activo y por instancia de enemigo. El motor calcula los valores derivados.

`combats.snapshot` es un `Json @db.JsonB` obligatorio sin valor predeterminado. Permite guardar y recuperar el estado anidado de un combate como una unidad sin añadir al personaje columnas para HP actuales u otros recursos temporales. Las claves, el estado del encuentro y su orden siguen disponibles para consultas relacionales.

| Dato                             | Qué identifica                                                                |
| -------------------------------- | ----------------------------------------------------------------------------- |
| `adventure_runs.content_version` | La versión del contenido estático utilizada por la aventura.                  |
| `combats.version`                | Revisión de la fila. Comienza en 0 y aumenta una vez por decisión confirmada. |
| `snapshot.schemaVersion`         | Versión 1 de la estructura JSON validada por el motor.                        |

El [flujo de persistencia](combat-persistence.md) usa las tablas existentes. `CombatRepository` crea juntos la aventura y el combate. Guarda el documento validado con Zod en `AWAITING_ACTION` o `FINISHED`. Cada actualización exige el identificador, la versión esperada, el estado activo y la asociación con la aventura del propietario. Una victoria cierra el entrenamiento como `COMPLETED` y una derrota como `FAILED`. El cierre es atómico. Ninguna decisión modifica la ficha persistente del personaje.

La [migración de recompensas](../apps/api/prisma/migrations/20261229190749_add_adventure_rewards/migration.sql) crea la tabla de recibos sin rellenar datos históricos. Los CHECK manuales `adventure_rewards_gold_check` y `adventure_rewards_experience_grants_check` exigen oro no negativo y un objeto JSONB. Zod comprueba la estructura interna en escritura y lectura.

La [migración de abandono](../apps/api/prisma/migrations/20261229175913_add_abandoned_combat_status/migration.sql) amplía únicamente el enum `combat_status`. El esquema ya admite abandonar un intento y conserva el UUID de cada personaje dentro del JSONB. Al abandonar durante un combate se actualizan su estado, revisión y `updated_at`, manteniendo el documento jugable intacto. Entre encuentros solo se cierra el intento. Consulta la [matriz de estados y bloqueos](adventure-flow.md).

## SQL manual

La [migración inicial](../apps/api/prisma/migrations/20261229125226_init/migration.sql) y la [cuarta migración](../apps/api/prisma/migrations/20261230074800_add_campaign_runs/migration.sql) completan el SQL generado por Prisma. Estos índices únicos parciales solo restringen las filas que cumplen su predicado.

| Índice                                 | Clave              | Predicado                 |
| -------------------------------------- | ------------------ | ------------------------- |
| `characters_one_protagonist_per_party` | `party_id`         | `is_protagonist = TRUE`   |
| `adventure_runs_one_active_per_party`  | `party_id`         | `status = 'ACTIVE'`       |
| `combats_one_active_per_adventure`     | `adventure_run_id` | `status = 'ACTIVE'`       |
| `parties_one_classic_per_user`         | `user_id`          | `campaign_run_id IS NULL` |

Los índices permiten como máximo un protagonista vigente por grupo, un intento activo por grupo, un combate activo por intento y un grupo clásico por usuario. El último se crea antes de retirar `parties_user_id_key`. La aplicación crea y verifica el grupo narrativo y su protagonista en la misma transacción que la partida.

Los 14 `CHECK` personalizados de la primera migración siguen vigentes.

| Tabla        | Reglas                                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------ |
| `parties`    | `gold >= 0`.                                                                                     |
| `characters` | `level` entre 1 y 20, `experience >= 0`, `max_hp > 0`.                                           |
| `characters` | `strength`, `dexterity`, `constitution`, `intelligence`, `wisdom` y `charisma` mayores que cero. |
| `characters` | `party_slot` nulo o desde 0. El protagonista debe tener `companion_id` nulo.                     |
| `combats`    | `encounter_index >= 0` y `version >= 0`.                                                         |

A ellos se suman los dos `CHECK` de recibos de 7B y los trece de C1. La [guía de partidas](campaign-runs.md#modelo-relacional-y-migración) detalla los ocho de `campaign_runs`, el oro narrativo a cero, los cuatro de ordinal y la unicidad compuesta adicional que exige Prisma 7.10.0.

## Revisión de futuras migraciones

1. Parte de una base temporal local con las migraciones versionadas aplicadas. Confirma la base y el usuario con `npm run db:check` y revisa `npm run db:migrate:status`. Prisma Migrate usa el permiso `CREATEDB` para crear una base temporal de comparación. Nunca uses `rpg_web` como base de sombra.
2. Modifica el esquema, ejecuta `npm run db:format` y `npm run db:validate`. Genera un [borrador de migración](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/customizing-migrations) con `npm run db:migrate:dev -- --name change_example --create-only`.
3. Revisa el nuevo `migration.sql` antes de aplicarlo. Comprueba los cambios de nombres, los índices parciales y los `CHECK` de las columnas afectadas. Documenta el SQL manual en el borrador. Corrige una migración ya aplicada mediante otra nueva.
4. Aplica el borrador revisado con `npm run db:migrate:dev` y regenera el cliente con `npm run db:generate`. Comprueba `npm run db:migrate:status` y `npm run db:migrate:diff`. Se espera un historial al día y ninguna diferencia entre el esquema de Prisma y la base local.
5. Comprueba también el SQL manual con las consultas de solo lectura siguientes y con `npm run test:db`. Prisma puede omitir características ajenas a su modelo al comparar esquemas.

```sql
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND indexdef LIKE '% WHERE %'
ORDER BY indexname;

SELECT conrelid::regclass AS table_name, conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace AND contype = 'c'
ORDER BY table_name, conname;
```

## Seed y comprobaciones

El [seed](../apps/api/prisma/seed.ts) y las pruebas de integridad requieren `NODE_ENV=development` y un servidor local. En una base recién migrada puedes ejecutar dos veces esta secuencia.

```sh
npm run db:seed
npm run db:check
```

El seed usa los [UUID fijos de desarrollo](../apps/api/prisma/development-data.ts) en una transacción. Serializa por usuario con un bloqueo transaccional consultivo. Busca el grupo clásico por propietario y `campaign_run_id IS NULL`, incluso si ya existen campañas. Crea los registros clásicos ausentes y conserva el oro, la experiencia, los atributos y las posiciones existentes. Si una identidad o una relación de propiedad entra en conflicto, revierte la operación.

En una base recién migrada sin partidas, ambas ejecuciones dejan el usuario `dev_player`, un grupo `Dev Party`, tres personajes de nivel 1, cero aventuras, combates, recibos y campañas. Dario es el protagonista (`fighter`, posición 0), seguido de Lyra (`cleric`, 1) y Aldren (`wizard`, 2). El seed conserva las partidas existentes.

- `npm run db:check` consulta la identidad de la conexión, la versión del servidor, los siete recuentos y la pertenencia de las fichas iniciales al grupo clásico. Admite una base migrada pendiente del seed.
- `npm run test:db` requiere una base temporal para las pruebas de integración y ejecuta las [pruebas de integridad](../apps/api/test/integrity.db-spec.ts) en PostgreSQL. Comprueba el código SQLSTATE y el nombre de la restricción en cada rechazo esperado, verifica la recuperación del JSONB y revierte sus escrituras. Las [pruebas HTTP de combate](../apps/api/test/combat.db-spec.ts) confirman datos temporales para hacerlos visibles desde conexiones independientes, verifican concurrencia y reanudación y retiran únicamente los registros de esos usuarios temporales. Las [pruebas de campaña](campaign-runs.md#estrategia-de-pruebas) cubren la creación atómica, la repetición de solicitudes y el aislamiento de ambos modos.
- `npm test` funciona sin PostgreSQL. El contrato de `GET /api/health` sigue limitado a la API y el motor.

## Configuración y diagnóstico

La [configuración de la CLI](../apps/api/prisma.config.ts) y el cliente usan las variables `POSTGRES_*` del entorno y del `.env` raíz. La terminal tiene prioridad. NestJS comparte un `PrismaService` por proceso. El generador `prisma-client` emite TypeScript en `apps/api/src/generated/prisma/` con imports `.js` compatibles con ESM y NodeNext.

En Prisma 7 con TypeScript 6.0.3, algunos `select` e `include` anidados pueden dificultar la inferencia de tipos. El seed y las comprobaciones separan las consultas por entidad y compilan en modo estricto sin reproducir el problema. Si una nueva consulta falla, comprueba los tipos con `npm test`, reduce la selección a los campos necesarios y usa los tipos generados para validar los argumentos.

| Síntoma                                 | Acción                                                                                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Cliente ausente o desactualizado        | Ejecuta `npm ci` si faltan dependencias y después `npm run db:generate`. Conserva los archivos generados fuera de Git.                       |
| Conexión rechazada o usuario inesperado | Verifica servicio, puerto, variables de la terminal y `.env`. Comprueba si hay dos servidores locales escuchando en puertos distintos.       |
| Error al crear la base de sombra        | Revisa que el rol de desarrollo disponga de `CREATEDB`. Para aplicar solo migraciones existentes usa `npm run db:migrate:deploy`.            |
| Drift o petición de reinicio            | Detén la operación. Contrasta el historial de Git, `_prisma_migrations` y los catálogos antes de preparar una corrección que preserve datos. |
| Conflicto del seed                      | Comprueba los UUID, el propietario del grupo y las posiciones ocupadas. Conserva los datos existentes al investigar el conflicto.            |

## Fichas heredadas de 7B

[La progresión de 7C](character-progression.md) conserva sus reglas en el esquema de C1. `experience` admite hasta 2 147 483 647. `max_hp` es un SMALLINT positivo de hasta 32 767. El CHECK de nivel sigue en 1–20 y la aplicación admite 1 y 2. Los recursos máximos se derivan de la clase y el nivel.

Con una copia de seguridad verificada, ejecuta `npm run progression:check` y revisa el destino y las inconsistencias. Solo `npm run progression:reconcile` con confirmación explícita de la base aplica las mejoras históricas de los grupos clásicos. Las migraciones, el seed, el arranque y las consultas no ejecutan esa regularización.
