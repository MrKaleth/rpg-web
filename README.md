# RPG Web

RPG web de gestión de grupo y combate PvE por turnos inspirado en el SRD 5.2.1 de D&D 2024. El proyecto sirve para aprender arquitectura full-stack con Angular y NestJS y construir un juego de portfolio ampliable.

**C2.3 · La última campanada.** Abre [Campañas](http://localhost:4200/campaigns) y crea una partida `last-bell@1.1.0` para jugar **La crecida**. Cada partida guarda su grupo y su crónica. Tras cinco elecciones llegarás al refugio. Es el final del tramo publicado y la partida sigue activa, sin opciones hasta la continuación. Las partidas `1.0.0` se conservan en modo de lectura.

Consulta la [interfaz narrativa](docs/narrative-ui.md), el [grafo del piloto](docs/narrative-graph.md), la [persistencia de decisiones](docs/narrative-persistence.md) y el [procedimiento para ensayar y desplegar C2](docs/c2-deployment.md). La [guía de C1](docs/campaign-runs.md) describe la edición histórica.

**Modo clásico · Hitos 5 a 7C.** Abre [Mi grupo](http://localhost:4200/party) y entra en [Aventuras](http://localhost:4200/adventures). Elige un entrenamiento o **La guarida de los goblins**. NestJS coordina el [motor](docs/combat-engine.md) y guarda cada decisión en PostgreSQL. La [guía de aventuras](docs/adventure-flow.md) explica el recorrido, los estados y las pruebas.

La pantalla [Mi grupo](http://localhost:4200/party) muestra el oro, los personajes activos y las reservas. La consulta del grupo sigue siendo de solo lectura. El acceso es provisional y exclusivo de desarrollo. Todos los clientes comparten la identidad configurada en el servidor.

## Inicio rápido

> **Conserva `rpg_web` en su versión actual.** La quinta migración se ensaya exclusivamente en bases desechables. Usa una base temporal independiente para probar esta rama, incluida la API. Antes del despliegue autorizado, sigue el [ensayo de restauración y verificación](docs/c2-deployment.md). La API de esta rama necesita las cinco migraciones. Si la base sigue en C1, detente antes del arranque.

Ejecuta los comandos desde la raíz del repositorio. Necesitas Node.js 24 LTS (desde 24.15.0), npm 11 y PostgreSQL 17 nativo o mediante Docker Compose. Las CLI de Angular, NestJS y Prisma se instalan con el proyecto.

Selecciona la versión de [`.nvmrc`](.nvmrc) con `fnm use 24.24.0` o `nvm use 24.24.0`. Comprueba qué ejecutables utiliza la terminal e instala las dependencias de los tres workspaces. Si el directorio está sincronizado con OneDrive, realiza la instalación en una copia limpia y aislada fuera de la sincronización.

```sh
node --version
npm --version
npm ci
```

Crea la configuración local una sola vez. En PowerShell ejecuta `if (!(Test-Path .env)) { Copy-Item .env.example .env }`. En Linux o macOS usa `test -f .env || cp .env.example .env`. Rellena `POSTGRES_PASSWORD` en la copia y conserva tus valores si ya tenías un `.env`.

Selecciona una base nueva para C2.3 en cada terminal que vaya a conectar con PostgreSQL. El ejemplo usa `$env:POSTGRES_DB = 'rpg_c23_local'` en PowerShell o `export POSTGRES_DB=rpg_c23_local` en Linux y macOS. Elige un nombre libre y mantenlo también en los comandos de preparación. Prepara [PostgreSQL nativo o Compose](#preparar-postgresql) y confirma servidor, puerto, usuario y base efectivos. Solo para inicializar esa base nueva ejecuta lo siguiente.

```sh
npm run db:generate
npm run db:migrate:deploy
npm run db:migrate:status
npm run db:migrate:diff
npm run db:seed
npm run db:check
```

Comprueba que cada comando ha terminado con código 0, que las cinco migraciones están aplicadas y que Prisma no detecta diferencias. `db:check` da siete recuentos del seed clásico. Para verificar las ocho tablas, incluidas las decisiones, usa [`campaign-integrity.ts full`](docs/narrative-persistence.md). Mantén las variables del destino temporal en esta misma terminal para arrancar la aplicación.

```sh
npm run dev
```

Abre [RPG Web](http://localhost:4200/) cuando Angular indique que está listo. Deben aparecer **API · Conectada** y **Motor · Disponible** junto al nombre `@rpg/engine`. Usa **Volver a comprobar** para repetir la petición. Detén los procesos de desarrollo con `Ctrl+C`. Si elegiste Compose, detén PostgreSQL por separado con `npm run db:down`.

Pulsa **Ver mi grupo** o abre [`/party`](http://localhost:4200/party) directamente. Con el seed inicial verás **Dev Party**, 0 de oro y las fichas de Dario, Lyra y Aldren en ese orden. Cada ficha muestra la posición desde 0, la clase, el nivel, los PG máximos, la experiencia y los seis atributos. **En reserva** aparece solo si hay personajes sin posición. **Volver al inicio** regresa a la pantalla técnica.

### Preparar PostgreSQL

**Windows con PostgreSQL 17.12 nativo.** Comprueba que el servicio esté en marcha y que la carpeta `bin` de PostgreSQL esté en el PATH con `psql --version`. Si ya tienes el rol de desarrollo, omite `createuser`. Crea la nueva base temporal con una cuenta administradora. Estos comandos de PowerShell piden las contraseñas de forma interactiva. Usa para el rol la misma contraseña que en el `.env` local.

```powershell
createuser -h 127.0.0.1 -p 5432 -U postgres --createdb --pwprompt rpg_local
createdb -h 127.0.0.1 -p 5432 -U postgres --owner=rpg_local rpg_c23_local
```

Verifica la identidad antes de migrar. Ajusta los parámetros si cambiaste los valores de ejemplo.

```powershell
psql -X -h 127.0.0.1 -p 5432 -U rpg_local -d rpg_c23_local -W -c "SELECT inet_server_addr(), inet_server_port(), current_database(), current_user, version()"
```

**Alternativa con Docker Compose.** Con Docker y Compose con soporte para `up --wait`, sigue las [comprobaciones del contenedor](docs/postgresql.md). Si el servidor nativo ya usa el puerto 5432, elige otro `POSTGRES_PORT` en la terminal antes de arrancar Compose.

En ambos casos, el rol necesita permisos para crear objetos en el esquema `public`. Para crear migraciones en desarrollo necesita también `CREATEDB`. Prisma usa una base de sombra temporal independiente.

## Arquitectura

```text
Navegador → Angular SPA :4200
                │ Proxy de desarrollo
                ▼
            NestJS + Express :3000 → GET /api/health → @rpg/engine
                ├ GET /api/campaigns y GET o POST /api/campaign-runs… → CampaignsModule
                ├ GET y POST /api/combats… → CombatModule → ContentModule y @rpg/engine
                │                                    └ CombatRepository → Prisma → PostgreSQL
                │ GET /api/party
                ▼
            PartyController → PartyService → CurrentUserService
                │ Los módulos de acceso a datos comparten PrismaService
                ▼
            PrismaPg → PostgreSQL :5432 (nativo o Compose)
```

| Ruta               | Paquete y responsabilidad                                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/`        | `@rpg/web` · Angular standalone, Router, SCSS y HttpClient. La ruta inicial representa el resultado de la petición con Signals.    |
| `apps/api/`        | `@rpg/api` · Monolito modular NestJS. Publica REST bajo `/api` y es la autoridad sobre la partida.                                 |
| `packages/engine/` | `@rpg/engine` · [Motor PvE](docs/combat-engine.md) con dados inyectables, snapshots validados con Zod y `getEngineInfo()`.         |
| `apps/api/prisma/` | Esquema, migraciones SQL, seed y verificación de la base de datos.                                                                 |
| `docs/`            | [Contratos REST](docs/api.md), [modelo y persistencia](docs/database.md) y [comprobaciones de Docker Compose](docs/postgresql.md). |

La raíz contiene los scripts y workspaces en `package.json`, el único `package-lock.json`, la configuración estricta común en `tsconfig.base.json`, ESLint y Prettier, `.env.example` y `docker-compose.yml`. [AGENTS.md](AGENTS.md) recoge los límites de cada capa y las decisiones futuras.

### Versiones de referencia

| Herramientas                                 | Versiones utilizadas                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------ |
| Node.js y npm                                | 24.24.0 LTS y 11.19.1                                                                |
| Angular y CLI                                | 22.3.4 y 22.3.2                                                                      |
| NestJS y CLI                                 | 12.7.6 y 12.1.0                                                                      |
| TypeScript y RxJS                            | 6.0.3 y 7.8.2                                                                        |
| Vitest y Supertest                           | 5.1.2 y 7.3.2                                                                        |
| Zod en `@rpg/engine` y `@rpg/api`            | 4.6.7                                                                                |
| ESLint, Angular ESLint y Prettier            | 10.17.0, 22.9.0 y 3.10.3                                                             |
| Prisma CLI, Client y adaptador PostgreSQL    | 7.10.0 en los tres paquetes de `@rpg/api`                                            |
| PostgreSQL nativo, `pg`, `@types/pg` y `tsx` | 17.12, 8.23.1, 8.23.1 y 4.23.16                                                      |
| Infraestructura local                        | Imagen `postgres:17.12` fijada en Compose. Configuración validada con Compose 5.8.1. |

Node 24 está dentro de los rangos de compatibilidad de [Angular](https://angular.dev/reference/versions) y [Prisma 7](https://www.prisma.io/docs/orm/v7/reference/system-requirements).

## Configuración local

El archivo [`.env.example`](.env.example) contiene valores de ejemplo exclusivos para desarrollo. Git excluye `.env`. Las variables definidas en la terminal tienen prioridad.

| Variable            | Ejemplo       | Uso                                                                                                |
| ------------------- | ------------- | -------------------------------------------------------------------------------------------------- |
| `NODE_ENV`          | `development` | Entorno de la API.                                                                                 |
| `API_PORT`          | `3000`        | Puerto de NestJS y destino del proxy de desarrollo.                                                |
| `DEV_USERNAME`      | `dev_player`  | Usuario consultado por la API en desarrollo. Si falta o está vacío se usa el valor de ejemplo.     |
| `POSTGRES_HOST`     | `127.0.0.1`   | Dirección para los clientes del equipo. La publicación de Docker queda restringida a esa interfaz. |
| `POSTGRES_PORT`     | `5432`        | Puerto del equipo que Docker redirige al 5432 del contenedor.                                      |
| `POSTGRES_USER`     | `rpg_local`   | Usuario inicial de PostgreSQL.                                                                     |
| `POSTGRES_PASSWORD` | Vacío         | Contraseña local del rol. Rellena este campo en `.env`.                                            |
| `POSTGRES_DB`       | `rpg_web`     | Valor de ejemplo. En C2.2 selecciona una base independiente en el proceso.                         |

NestJS, la CLI de Prisma y los scripts comparten [la configuración de conexión](apps/api/src/database/database-config.ts). Node carga el archivo raíz desde la ubicación del módulo. La URL se construye en memoria con las cinco variables `POSTGRES_*` y codifica los caracteres especiales. Si la contraseña contiene `#` o espacios, delimítala con comillas simples en `.env`. Evita definir una segunda `DATABASE_URL`.

El proxy de desarrollo se ejecuta en Node y usa únicamente `API_PORT` para construir el destino. Las credenciales de PostgreSQL quedan fuera de la aplicación del navegador. Reinicia los procesos después de cambiar el puerto.

## Crear y recuperar una partida

En [Nueva partida](http://localhost:4200/campaigns/new), introduce un nombre de 2 a 24 puntos de código y elige guerrero, clérigo o mago. Comprueba los atributos y pulsa **Crear partida**. F5 vuelve a consultar el detalle por ID. Vuelve a [Campañas](http://localhost:4200/campaigns) para abrir otra partida guardada.

Si se pierde la respuesta, consulta primero tus partidas. **Reintentar solicitud pendiente** recupera la misma creación incluso si el servidor ya la confirmó. **Descartar y empezar una nueva** elimina la solicitud de la pestaña. Crear de nuevo con esos mismos datos puede guardar una segunda partida. Lee el [ciclo de la solicitud](docs/campaign-runs.md#angular-y-recuperación).

En `/campaigns/:campaignRunId`, lee la escena, elige una opción y consulta la crónica. La API confirma la elección y Angular carga el detalle actualizado. Si aparece una decisión pendiente, **Actualizar partida** solo consulta el estado. **Reintentar la decisión pendiente** vuelve a enviar la elección original. Descartar el seguimiento no deshace una decisión ya guardada.

Para comprobar la interfaz, ejecuta `npm test -w @rpg/web -- --include="src/app/features/campaigns/**/*.spec.ts"` y después `npm test -w @rpg/web`. La [guía de verificación](docs/narrative-ui.md) explica cómo comparar las rutas de rescate y alarma, recargar y recuperar una decisión con el navegador.

## Consulta del grupo

En `apps/api/src/modules/`, `UsersModule` exporta `CurrentUserService`. Solo con `NODE_ENV=development` resuelve el identificador de `DEV_USERNAME` por nombre. Todos los clientes de esa instancia comparten la misma identidad provisional. El servidor ignora identificadores enviados en cabeceras o parámetros de consulta. Si falta el usuario, comprueba la configuración y los datos del seed. Cambiar `DEV_USERNAME` requiere reiniciar la API.

`PartyModule` atiende `GET /api/party`. `PartyService` consulta el grupo clásico por el usuario resuelto y `campaignRunId: null` y selecciona los campos necesarios del grupo y sus personajes con Prisma. PostgreSQL ordena los activos por posición y las reservas por nombre e identificador. `PartyMapper` agrupa los atributos y entrega el [contrato público](docs/api.md).

Angular carga `apps/web/src/app/features/party/` al entrar en `/party`. `PartyApiService` utiliza la ruta relativa de la API. `PartyStore` mantiene los datos, la carga y los errores con Signals durante la vida de la página. Las listas de activos y reservas se derivan de la respuesta y conservan su orden.

## Aventuras y entrenamiento

Tras superar la patrulla en la guarida puedes volver al grupo, cerrar el navegador y retomar el intento desde **Aventuras**. Revisa los HP y los espacios de conjuro antes de continuar hacia el jefe. Cada personaje caído volverá con 1 HP. Los daños posteriores de la apertura del segundo combate ya aparecen en su estado confirmado.

Al superar los dos encuentros de una guarida nueva obtienes **25 de oro para el grupo y 100 XP por participante**, incluidos los caídos. El [recibo](docs/adventure-rewards.md) se guarda junto al resultado. Vuelve a **Mi grupo** para consultar los saldos acumulados. El entrenamiento y los intentos de la guarida iniciados en 7A siguen sin recompensa.

Puedes abandonar cualquier intento activo tras confirmarlo. El resultado se conserva en `/adventures?run=…`. El siguiente intento vuelve a empezar con el grupo recuperado. También se puede [jugar el entrenamiento desde PowerShell](docs/api.md#jugar-desde-powershell).

### Combate de entrenamiento

Con la base preparada y `npm run dev` activo, consulta `GET /api/combats/active`. Una respuesta 204 indica que puedes crear una partida con `POST /api/combats`. Para continuar, selecciona una opción de `availableActions` y envía la intención junto con `expectedVersion` a `POST /api/combats/:combatId/actions`. El servidor resuelve el turno y las decisiones automáticas de los goblins. Si recibes un conflicto de versión, consulta el combate por su ID y revisa el nuevo menú.

En **Mi grupo**, pulsa **Entrenamiento** para entrar en [`/combat`](http://localhost:4200/combat). Si ya tienes un enfrentamiento activo, se reanuda. En caso contrario, pulsa **Iniciar combate**. El grupo entra con HP y recursos completos. Puede que la patrulla actúe antes que tú.

Elige una habilidad y pulsa un objetivo marcado. Las acciones individuales sin coste adicional se envían en ese momento. Confirma los gastos de recursos, las áreas y el final de turno si aún puedes actuar. Pulsa Escape para cancelar la selección. Puedes acelerar la secuencia, omitirla y abrir los dados del registro para revisar las tiradas.

La URL con `?id` recupera también un resultado terminado. Al recargar se conserva la partida y se vacía el registro visual. El entrenamiento deja intactos el oro y la progresión. Consulta la [guía de interfaz](docs/combat-ui.md) y los [ejemplos HTTP](docs/api.md#combates-de-entrenamiento). Ejecuta `npm test -w @rpg/web` para probar Angular por separado.

## Persistencia y migraciones

El [generador de Prisma 7](https://www.prisma.io/docs/orm/v7/prisma-schema/overview/generators) escribe TypeScript en `apps/api/src/generated/prisma/` con imports ESM terminados en `.js`. Los scripts de compilación y prueba de la API, el seed y `db:check` lo generan antes de usarlo. La instalación, la compilación, el arranque y las pruebas ordinarias dejan las migraciones y el seed para su ejecución explícita. Puedes compilar y ejecutar `npm test` sin `.env` ni servidor de base de datos.

El seed requiere `NODE_ENV=development` y un servidor local. En una base nueva, `db:check` debe mostrar un usuario `dev_player`, un grupo clásico `Dev Party`, tres personajes (Dario, Lyra y Aldren), cero aventuras, combates, recibos de recompensa y partidas de campaña. Estos siete recuentos del seed excluyen `campaign_decisions`. Para comprobar las ocho tablas usa [el verificador en modo `full`](docs/narrative-persistence.md). Al repetir el seed se conserva el progreso y quedan intactos los grupos narrativos. Los valores iniciales sirven únicamente para desarrollo.

Para cambiar [el esquema](apps/api/prisma/schema.prisma), parte de una base temporal local al día. Revisa el borrador SQL antes de aplicarlo y conserva los índices parciales y los `CHECK` documentados en [la guía de persistencia](docs/database.md#revisión-de-futuras-migraciones).

```sh
npm run db:format
npm run db:validate
npm run db:migrate:dev -- --name change_example --create-only
# Revisa el nuevo migration.sql y completa el SQL manual necesario.
npm run db:migrate:dev
npm run db:generate
npm run db:migrate:status
npm run db:migrate:diff
# Selecciona una base desechable de integración con las cinco migraciones antes de seguir.
npm run test:db
```

## Compilación y dependencia interna

`@rpg/api` declara `@rpg/engine` con la versión local `0.1.0`. npm enlaza el workspace en `node_modules/@rpg/engine`. El controlador importa la función por el nombre público del paquete.

```ts
import { getEngineInfo } from '@rpg/engine';
```

La API y el motor usan ESM y resolución `NodeNext`. El campo `exports` del motor permite que TypeScript encuentre `dist/index.d.ts` y Node cargue `dist/index.js`. Angular se comunica exclusivamente por HTTP.

```sh
npm run build
npm run start:api
```

La compilación completa sigue el orden motor → API → web. Genera `packages/engine/dist/`, `apps/api/dist/` y `apps/web/dist/web/browser/`. El segundo comando ejecuta la API compilada sin modo watch. También puedes ejecutar `node apps/api/dist/main.js` desde la raíz. Mantén instalado el monorepo y el motor compilado al ejecutar la API.

En desarrollo, `dev` y `dev:api` esperan a que termine `build:api`, que compila primero el motor. Después, dos procesos `tsc --watch` recompilan los cambios de TypeScript. `node --watch` reinicia NestJS cuando cambia el JavaScript que ha cargado, incluso si solo cambia la implementación del motor y sus tipos siguen iguales.

## Verificar la integración

Con `npm run dev` activo, consulta ambas direcciones desde otra terminal.

```sh
node -e "fetch('http://127.0.0.1:3000/api/health').then(r => r.json()).then(console.log)"
node -e "fetch('http://localhost:4200/api/health').then(r => r.json()).then(console.log)"
```

Ambas deben devolver HTTP 200 con el mismo contenido.

```json
{ "status": "ok", "engine": { "name": "@rpg/engine" } }
```

- Para comprobar la recarga, cambia temporalmente el nombre devuelto en `packages/engine/src/index.ts`, espera al reinicio y pulsa **Volver a comprobar**. Restaura el valor original y repite.
- Para simular una caída, detén `dev` y lanza solo `npm run dev:web`. La pantalla indicará que la API está sin conexión y el motor sin verificar. Ejecuta `npm run dev:api` en otra terminal y vuelve a comprobar.
- El endpoint verifica la ejecución del motor. Comprueba PostgreSQL por separado con `npm run db:check`.

Para comprobar la consulta de grupo con la base ya migrada y el seed aplicado, inicia `npm run dev` y ejecuta estos comandos desde otra terminal PowerShell.

```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/party | ConvertTo-Json -Depth 5
Invoke-RestMethod http://localhost:4200/api/party | ConvertTo-Json -Depth 5
```

Ambas respuestas deben coincidir. Para probar **Reintentar**, arranca únicamente `npm run dev:web`, entra en `/party`, inicia `npm run dev:api` desde otra terminal y pulsa el botón cuando NestJS esté listo.

## Comandos de la raíz

| Comando                         | Resultado                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------- |
| `npm ci`                        | Instala exactamente las dependencias del archivo de bloqueo.                                |
| `npm run dev`                   | Inicia API, motor y Angular con recarga.                                                    |
| `npm run dev:api`               | Inicia la API y los compiladores de API y motor.                                            |
| `npm run dev:web`               | Sirve Angular en el puerto 4200 con proxy.                                                  |
| `npm run dev:engine`            | Compila el motor y observa cambios.                                                         |
| `npm run build`                 | Compila los tres workspaces en orden.                                                       |
| `npm run build:engine`          | Emite JavaScript y declaraciones del motor.                                                 |
| `npm run build:api`             | Compila motor y API.                                                                        |
| `npm run build:web`             | Genera la SPA optimizada.                                                                   |
| `npm run start:api`             | Arranca la API ya compilada.                                                                |
| `npm test`                      | Compila el motor y ejecuta Vitest en los tres workspaces una vez, sin necesitar PostgreSQL. |
| `npm run test:engine`           | Comprueba los tipos del motor y sus pruebas y ejecuta solo esa suite con Vitest.            |
| `npm run lint`                  | Comprueba TypeScript, configuración JavaScript y plantillas Angular con ESLint.             |
| `npm run format:check`          | Comprueba el formato con Prettier.                                                          |
| `npm run format`                | Aplica el formato de Prettier.                                                              |
| `npm run db:generate`           | Genera el cliente Prisma de la API.                                                         |
| `npm run db:validate`           | Valida el esquema.                                                                          |
| `npm run db:format`             | Formatea el esquema.                                                                        |
| `npm run db:migrate:dev`        | Crea y aplica migraciones de desarrollo. Acepta `-- --name nombre --create-only`.           |
| `npm run db:migrate:status`     | Comprueba el historial de migraciones.                                                      |
| `npm run db:migrate:deploy`     | Aplica migraciones versionadas pendientes.                                                  |
| `npm run db:migrate:diff`       | Compara la base y el esquema Prisma. Devuelve 2 si hay diferencias.                         |
| `npm run db:seed`               | Crea los datos iniciales de desarrollo que falten.                                          |
| `npm run db:check`              | Verifica conexión, tablas y datos de desarrollo en una transacción de solo lectura.         |
| `npm run db:studio`             | Abre Prisma Studio con la CLI local.                                                        |
| `npm run test:db`               | Compila el motor y comprueba integridad, API y concurrencia en PostgreSQL temporal.         |
| `npm run progression:check`     | Diagnostica en modo de solo lectura la progresión clásica.                                  |
| `npm run progression:reconcile` | Regulariza grupos clásicos con destino confirmado y respaldo verificado previamente.        |
| `npm run progression:simulate`  | Compara ambos niveles en la guarida sin conexión a PostgreSQL.                              |
| `npm run db:up`                 | Inicia PostgreSQL y espera a que pase el healthcheck.                                       |
| `npm run db:logs`               | Sigue los registros de PostgreSQL hasta pulsar `Ctrl+C`.                                    |
| `npm run db:down`               | Detiene el servicio y conserva el volumen nombrado.                                         |

`npm test` ejecuta las pruebas del motor, la API y Angular sin conexión a PostgreSQL. Reserva una **base desechable y exclusiva** con las cinco migraciones para `npm run test:db`. Define `POSTGRES_DB` en la terminal, por ejemplo `rpg_c22_test_local`, y comprueba los [requisitos del destino de integración](docs/narrative-persistence.md). Las pruebas de concurrencia confirman decisiones inmutables entre conexiones independientes. Sus datos se retiran con esa base al terminar el ensayo.

## Problemas habituales

| Síntoma                                                   | Qué revisar                                                                                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `EBADENGINE` o la CLI rechaza Node                        | Comprueba `node --version` y `npm --version` en la terminal actual. Selecciona Node 24 y repite `npm ci` en la raíz.            |
| No se resuelve `@rpg/engine`                              | Ejecuta `npm ls @rpg/engine` y `npm run build:engine`. Si falta el enlace local, detén los procesos y ejecuta `npm ci`.         |
| Puerto ocupado o error 502 en `/api/health`               | Comprueba la API directamente, revisa `API_PORT` y reinicia `npm run dev`. Evita arrancar dos veces el mismo servicio.          |
| Docker no responde                                        | Comprueba `docker info` y `docker compose version`. Si el puerto 5432 está ocupado cambia `POSTGRES_PORT`.                      |
| PostgreSQL rechaza el acceso tras editar el archivo local | La imagen utiliza los valores de inicialización al crear el volumen. Recupera las credenciales anteriores si ya contiene datos. |

## Progresión del grupo clásico

Tras tres victorias premiadas desde el seed, cada participante alcanza 300 XP y sube a nivel 2. En **Mi grupo** verás los nuevos máximos, el progreso individual y las capacidades de conjuro. La XP sigue acumulándose. La cuarta victoria mantiene las mejoras.

Para fichas heredadas de 7B en una base con el esquema de C1, haz una copia de seguridad y ejecuta `npm run progression:check`. Sigue el [procedimiento de regularización](docs/character-progression.md) antes de usar `npm run progression:reconcile`. La actualización es explícita. Puedes comparar el desgaste de ambos niveles con `npm run progression:simulate` sin conectar a la base.
