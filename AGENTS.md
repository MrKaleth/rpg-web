# RPG Web

RPG web de gestión de grupo y combate PvE por turnos inspirado en el SRD 5.2.1 de D&D 2024. El grupo incluye al protagonista y a compañeros reclutables. La progresión de referencia es de 20 niveles y el combate se desarrolla sin tablero táctico.

Avanza por hitos hacia una primera experiencia jugable de principio a fin (vertical slice). Respeta el alcance del hito en curso. El Hito 7A permite jugar aventuras lineales con desgaste entre encuentros. El Hito 7B añade recompensas persistentes. El Hito 7C aplica la [progresión](docs/character-progression.md) hasta nivel 2. C1 permite crear y consultar partidas de campaña independientes hasta la ficha inicial.

## Arquitectura y límites

- Usa npm workspaces desde la raíz, con un único `package-lock.json`. Instala con `npm ci`.
- `apps/web` (`@rpg/web`) usa Angular standalone, Signals y servicios. Consume la API REST mediante HTTP. No importes el motor desde Angular ni dupliques reglas de negocio en el cliente.
- `apps/api` (`@rpg/api`) es un monolito modular NestJS. El backend tiene la autoridad sobre el estado de la partida. Importa el motor por su nombre público `@rpg/engine` y compílalo antes que la API.
- `packages/engine` (`@rpg/engine`) contiene el motor en TypeScript puro. Centraliza las exportaciones en `src/index.ts`. Mantén el motor independiente de Angular, NestJS, Prisma y cualquier infraestructura.
- PostgreSQL 17 es la fuente de verdad. Usa el servicio nativo en Windows o Docker Compose como alternativa. La API comparte `PrismaService` con Prisma 7, `PrismaPg` y la configuración `POSTGRES_*` del `.env` raíz. La autenticación del Hito 8 usará sesiones persistentes, cookies HttpOnly, Argon2id y protección CSRF.

## Partidas de campaña

- Sigue la [guía de C1](docs/campaign-runs.md). Una cuenta admite varias partidas del mismo guion y como máximo un grupo clásico. Resuelve este último por dueño y `campaignRunId: null`, también en consultas anidadas, bloqueos, premios, seed y progresión. El índice parcial protege esa combinación. Evita elegir un grupo solo por `userId`.
- En `CampaignsModule` comprueba dueño e ID antes de resolver la definición histórica exacta. Conserva la FK compuesta, el oro narrativo a cero y los ordinales exclusivamente para protagonistas de campaña. Los protagonistas históricos quedan fuera de las reservas.
- Valida nombre y cabecera en el servidor. Resuelve el reintento por usuario, clave y huella antes de comprobar la vigencia del catálogo. Crea y verifica partida, grupo y protagonista en la misma transacción. Tras un conflicto de unicidad, relee solo si coincide el índice de creación, una vez revertida la operación.
- En Angular usa stores de página separados para catálogo y listado, creación y detalle. La URL identifica la partida. Cancela lecturas obsoletas, comprueba el ID y recarga tras restaurar BFCache. Persiste en `sessionStorage` solo la intención pendiente. Ofrece reintento explícito y descarte por separado. Mantén en espejo los casos Unicode de API y web.
- Reserva para C2 la primera decisión narrativa y su control de versión. Mantén independiente `Combat.version`.

## Consulta del grupo

- En `apps/api/src/modules/`, `UsersModule` resuelve el usuario mediante `CurrentUserService` solo con `NODE_ENV=development`. `DEV_USERNAME` vale `dev_player` por defecto. Mantén esta identidad provisional en el servidor hasta incorporar sesiones.
- `PartyModule` consulta PostgreSQL mediante Prisma, ordena los personajes y devuelve DTO propios en [`GET /api/party`](docs/api.md). El slot 0 es activo. Las reservas llevan `partySlot: null`.
- Angular carga `features/party` en `/party`. Conserva los modelos HTTP independientes, `PartyApiService` y las señales de `PartyStore` con alcance de página. Para probar el flujo usa `npm run db:check`, `npm run dev` y **Ver mi grupo**. Verifica también `npm run test:db` si cambias la consulta.

## Persistencia

- Usa la CLI local de `@rpg/api` mediante los scripts raíz. Mantén alineados Prisma, Client y el adaptador en la versión 7. El cliente ESM de `apps/api/src/generated/prisma/` se regenera con `npm run db:generate` y queda fuera de Git.
- Tras `npm run db:format` y `npm run db:validate`, crea borradores con `npm run db:migrate:dev -- --name nombre --create-only`. Documenta el SQL manual para índices parciales y restricciones en [la guía de persistencia](docs/database.md). Versiona el SQL y conserva intactas las migraciones aplicadas.
- Durante C1 conserva `rpg_web` en 7C y sigue el [procedimiento manual posterior a la fusión](docs/campaign-runs.md#migración-manual-de-rpg_web-después-de-fusionar-c1-en-main) para actualizarla. Fija `POSTGRES_DB` en el proceso y comprueba el destino efectivo antes de usar la API o herramientas de C1 con una base temporal independiente.
- Aplica migraciones existentes en la copia con `npm run db:migrate:deploy`, verifica `npm run db:migrate:status` y `npm run db:migrate:diff`. En una instalación limpia, `npm run db:seed` prepara el grupo clásico. Usa `npm run db:check` para leer las siete tablas y `npm run test:db` solo en temporales. Las pruebas concurrentes confirman datos y limpian únicamente sus registros. Mantén `npm test` independiente de PostgreSQL.

## Motor de combate

- Consulta la [guía del motor](docs/combat-engine.md). Separa el `Character` persistente del `Combatant` temporal y distingue estado, intenciones y eventos. Evita Event Sourcing y lenguajes de reglas personalizados.
- Conserva las entradas inmutables e inyecta el catálogo y `DiceRoller` mediante `CombatContext`. Usa `createCombat()`, `executeAction()`, `advanceCombat()` y `getAvailableActions()`. Respeta el límite de 100 pasos automáticos por llamada.
- Define el contenido estático en TypeScript o JSON mediante `AbilityDefinition`. Distingue `EffectDefinition` de `ActiveEffect`. Comparte las reglas de objetivos, costes y resolución entre jugador e IA. Mantén la economía de acciones ampliable.
- Valida snapshots con `combatSnapshotSchema.safeParse()` solo en `AWAITING_ACTION` o `FINISHED`. Guarda el objeto en JSONB. Separa la estructura `schemaVersion`, la revisión de concurrencia `version` y el catálogo `contentVersion`.
- Ejecuta `npm run test:engine` desde la raíz con datos y dados controlados de `packages/engine/tests/`. Mantén las pruebas independientes de las aplicaciones y de PostgreSQL. La suite está incluida en `npm test`.

## Combate persistente

- Sigue la [guía de persistencia](docs/combat-persistence.md) y el [contrato REST](docs/api.md#combates-de-entrenamiento). `CombatService` coordina el motor. `ContentModule` resuelve el catálogo versionado y `CombatantFactory` construye participantes independientes.
- Obtén el propietario con `CurrentUserService` y el actor desde el snapshot. Las consultas GET no tiran dados ni modifican la partida. Los eventos pertenecen solo a la operación confirmada.
- Comparte las operaciones transaccionales entre `CombatRepository` y `AdventureRunRepository`. Para modificar un intento existente bloquea su fila, relee el último encuentro y verifica propiedad, estado, ID y revisión. Cierra los recursos de forma atómica cuando corresponda.
- Ejecuta `npm run test:db` para comprobar JSONB, reanudación, rollback y carreras reales. Usa datos temporales identificables y limpia solo los creados por la prueba.

## Aventuras

- Consulta el [flujo de aventuras](docs/adventure-flow.md). Resuelve el contenido por ID y versión. El primer snapshot fija el grupo mediante `source.characterId`. Usa `transitionParty()` para continuar sin restaurar recursos.
- Conserva las [recompensas de 7B](docs/adventure-rewards.md). Separa definiciones vigentes e históricas. El cierre elegible confirma en una transacción el combate, el intento, el recibo único y los incrementos de oro y XP. Valida el JSONB y los participantes originales, incluidos los caídos.
- Calcula el nivel y los HP desde las fichas bloqueadas en la misma transacción de la recompensa. Revalida el grupo después de bloquear Party al crear. Conserva el perfil histórico al continuar. Las capacidades y los umbrales proceden de `@rpg/engine`.
- Usa `npm run progression:check` para diagnosticar. Reserva `npm run progression:reconcile` para una regularización explícita con respaldo y destino confirmado. Nunca regularices al arrancar o al leer el grupo.
- Respeta el orden relativo de bloqueos de grupo, intento, combate y personajes por UUID. Solo el inicio y los cierres económicos bloquean el grupo. Ejecuta las pruebas económicas con PostgreSQL temporal.
- Presenta `rewardPreview` y `grantedRewards` por separado. Recupera los saldos actuales con un GET sin caché por activación de `/party`. Evita los incrementos locales.
- Una victoria intermedia deja el intento activo sin combate activo. El abandono durante combate conserva su snapshot y cierra ambos recursos. Entre encuentros conserva íntegra la victoria anterior.
- En `/adventures` declara `AdventureStore` en la página y usa las operaciones del DTO. Al iniciar o continuar, transfiere el combate mediante `NavigationExtras.info`. Captura `Router.currentNavigation()` durante la activación de la página de combate y consume la información una vez. F5 recupera por ID.

## Interfaz de combate

- Consulta la [guía de interfaz](docs/combat-ui.md). En `features/combat`, declara `CombatStore` y `CombatPlaybackService` en la página. Invalida peticiones y temporizadores al salir o cambiar de combate.
- Construye decisiones con `availableActions` y la versión de `confirmedCombat`. Mantén separados el estado confirmado, la proyección visual y la fase de interacción. Reproduce solo eventos confirmados y sincroniza la vista al terminar u omitir.
- Recupera `/combat?id=…` mediante GET por ID. Usa `/active` al entrar sin ID. Ante una escritura incierta, vuelve a leer antes de permitir otra decisión. Evita reintentos automáticos de POST.
- Ejecuta `npm test -w @rpg/web` desde la raíz y revisa bajo `npm run dev` la selección por teclado, el modo de movimiento reducido y los tamaños de 320 a 1440 px.

## Convenciones y comprobaciones

- Escribe el código y los nombres de clases, funciones, variables y archivos en inglés. Redacta la documentación y las explicaciones en español.
- Mantén TypeScript estricto. Usa `any` solo con justificación técnica.
- Separa dominio, aplicación e infraestructura. Prioriza la composición y evita la herencia innecesaria, las abstracciones prematuras y la sobreingeniería.
- Añade dependencias solo para necesidades concretas. Justifica de antemano cualquier cambio de tecnología o de versión principal acordada.
- Actualiza la documentación al cambiar la estructura o los comandos. Antes de terminar, ejecuta las comprobaciones pertinentes desde la raíz con `npm run lint`, `npm test` y `npm run build`.
- Si modificas la integración, arranca `npm run dev` y comprueba `GET /api/health` tanto en la API como a través del proxy de Angular. Verifica también que la API compilada resuelva el motor en ejecución.

## Hoja de ruta

1. Infraestructura y monorepo.
2. PostgreSQL, Prisma 7, migraciones y seed.
3. Consulta del grupo (party) desde Angular.
4. Motor de combate y pruebas unitarias.
5. API de combate y persistencia JSONB.
6. Interfaz de combate jugable.
7. Flujo de aventuras (7A), recompensas (7B) y progresión (7C). Campañas independientes y creación mínima de protagonista (C1).
8. Autenticación y sesiones.
9. Pruebas de integración y despliegue.
