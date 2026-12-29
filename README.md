# RPG Web

RPG web de gestión de grupo y combate PvE por turnos inspirado en el SRD 5.2.1 de D&D 2024. El proyecto sirve para aprender arquitectura full-stack con Angular y NestJS y construir un juego de portfolio ampliable. El primer objetivo jugable será completar una aventura corta con un grupo de personajes.

**Hito 1 · Infraestructura.** La pantalla técnica de Angular consulta a NestJS por HTTP y muestra si la API ha ejecutado el motor. PostgreSQL tiene configuración local independiente. La API aún no consulta la base de datos. El juego, la persistencia y la autenticación están pendientes.

## Inicio rápido

Ejecuta los comandos desde la raíz del repositorio. Necesitas Node.js 24 LTS (desde 24.15.0), npm 11 y, para PostgreSQL, Docker con el complemento Compose y soporte para `up --wait`. Las CLI de Angular y NestJS se instalan con el proyecto.

Si utilizas nvm, selecciona la versión de [`.nvmrc`](.nvmrc) con `nvm install 24.24.0` y `nvm use 24.24.0`. Comprueba qué ejecutables utiliza la terminal e instala las dependencias de los tres workspaces.

```sh
node --version
npm --version
npm ci
```

Crea el archivo local de configuración una sola vez. En PowerShell ejecuta `Copy-Item .env.example .env`. En Linux o macOS ejecuta `cp .env.example .env`. Si ya existe un `.env`, conserva tus valores.

Con Docker en marcha, valida la configuración e inicia PostgreSQL.

```sh
docker compose config --quiet
npm run db:up
docker compose ps
```

Para trabajar únicamente con la integración web, API y motor puedes omitir los tres comandos de Docker durante el Hito 1.

```sh
npm run dev
```

Abre [RPG Web](http://localhost:4200/) cuando Angular indique que está listo. Deben aparecer **API · Conectada** y **Motor · Disponible** junto al nombre `@rpg/engine`. Usa **Volver a comprobar** para repetir la petición. Detén los procesos de desarrollo con `Ctrl+C`. PostgreSQL se detiene por separado con `npm run db:down`.

## Arquitectura

```text
Navegador → Angular SPA :4200
                │ GET /api/health (proxy de desarrollo)
                ▼
            NestJS + Express :3000 → @rpg/engine → getEngineInfo()

Docker Compose → PostgreSQL :5432 (integración con la API prevista en el Hito 2)
```

| Ruta               | Paquete y responsabilidad                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/`        | `@rpg/web` · Angular standalone, Router, SCSS y HttpClient. La ruta inicial representa el resultado de la petición con Signals. |
| `apps/api/`        | `@rpg/api` · Monolito modular NestJS. Publica REST bajo `/api` y será la autoridad sobre la partida.                            |
| `packages/engine/` | `@rpg/engine` · Biblioteca privada de TypeScript puro. Solo exporta la función técnica `getEngineInfo()`.                       |
| `docs/`            | [Comprobaciones locales de PostgreSQL](docs/postgresql.md).                                                                     |

La raíz contiene los scripts y workspaces en `package.json`, el único `package-lock.json`, la configuración estricta común en `tsconfig.base.json`, ESLint y Prettier, `.env.example` y `docker-compose.yml`. [AGENTS.md](AGENTS.md) recoge los límites de cada capa y las decisiones futuras.

### Versiones de referencia

| Herramientas                      | Versiones utilizadas                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------ |
| Node.js y npm                     | 24.24.0 LTS y 11.19.1                                                                |
| Angular y CLI                     | 22.3.4 y 22.3.2                                                                      |
| NestJS y CLI                      | 12.7.6 y 12.1.0                                                                      |
| TypeScript y RxJS                 | 6.0.3 y 7.8.2                                                                        |
| Vitest y Supertest                | 5.1.2 y 7.3.2                                                                        |
| ESLint, Angular ESLint y Prettier | 10.17.0, 22.9.0 y 3.10.3                                                             |
| Infraestructura local             | Imagen `postgres:17.12` fijada en Compose. Configuración validada con Compose 5.8.1. |

Node 24 está dentro de los rangos de compatibilidad de [Angular](https://angular.dev/reference/versions) y [Prisma 7](https://www.prisma.io/docs/orm/v7/reference/system-requirements). Este último se incorporará en el siguiente hito.

## Configuración local

El archivo [`.env.example`](.env.example) contiene valores de ejemplo exclusivos para desarrollo. Git excluye `.env`. Las variables definidas en la terminal tienen prioridad.

| Variable            | Ejemplo                       | Uso                                                                                                |
| ------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------- |
| `NODE_ENV`          | `development`                 | Entorno de la API.                                                                                 |
| `API_PORT`          | `3000`                        | Puerto de NestJS y destino del proxy de desarrollo.                                                |
| `POSTGRES_HOST`     | `127.0.0.1`                   | Dirección para los clientes del equipo. La publicación de Docker queda restringida a esa interfaz. |
| `POSTGRES_PORT`     | `5432`                        | Puerto del equipo que Docker redirige al 5432 del contenedor.                                      |
| `POSTGRES_USER`     | `rpg_local`                   | Usuario inicial de PostgreSQL.                                                                     |
| `POSTGRES_PASSWORD` | Valor local en `.env.example` | Contraseña inicial. Elige un valor propio antes del primer arranque.                               |
| `POSTGRES_DB`       | `rpg_web`                     | Base de datos inicial.                                                                             |

NestJS carga el archivo raíz desde la ubicación de su módulo. El proxy de desarrollo se ejecuta en Node y usa únicamente `API_PORT` para construir el destino. Las credenciales de PostgreSQL quedan fuera de la aplicación del navegador. Reinicia los procesos después de cambiar el puerto.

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
- El endpoint verifica la ejecución del motor. El estado de PostgreSQL se comprueba [por separado](docs/postgresql.md).

## Comandos de la raíz

| Comando                | Resultado                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| `npm ci`               | Instala exactamente las dependencias del archivo de bloqueo.                                |
| `npm run dev`          | Inicia API, motor y Angular con recarga.                                                    |
| `npm run dev:api`      | Inicia la API y los compiladores de API y motor.                                            |
| `npm run dev:web`      | Sirve Angular en el puerto 4200 con proxy.                                                  |
| `npm run dev:engine`   | Compila el motor y observa cambios.                                                         |
| `npm run build`        | Compila los tres workspaces en orden.                                                       |
| `npm run build:engine` | Emite JavaScript y declaraciones del motor.                                                 |
| `npm run build:api`    | Compila motor y API.                                                                        |
| `npm run build:web`    | Genera la SPA optimizada.                                                                   |
| `npm run start:api`    | Arranca la API ya compilada.                                                                |
| `npm test`             | Compila el motor, comprueba los tipos de la API y ejecuta Vitest en API y web una sola vez. |
| `npm run lint`         | Comprueba TypeScript, configuración JavaScript y plantillas Angular con ESLint.             |
| `npm run format:check` | Comprueba el formato con Prettier.                                                          |
| `npm run format`       | Aplica el formato de Prettier.                                                              |
| `npm run db:up`        | Inicia PostgreSQL y espera a que pase el healthcheck.                                       |
| `npm run db:logs`      | Sigue los registros de PostgreSQL hasta pulsar `Ctrl+C`.                                    |
| `npm run db:down`      | Detiene el servicio y conserva el volumen nombrado.                                         |

La prueba HTTP de NestJS usa Supertest y comprueba la llamada real a la función del motor. Las pruebas de Angular simulan respuestas de red y cubren la carga, la identificación del motor, la desconexión y el reintento.

## Problemas habituales

| Síntoma                                                   | Qué revisar                                                                                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `EBADENGINE` o la CLI rechaza Node                        | Comprueba `node --version` y `npm --version` en la terminal actual. Selecciona Node 24 y repite `npm ci` en la raíz.            |
| No se resuelve `@rpg/engine`                              | Ejecuta `npm ls @rpg/engine` y `npm run build:engine`. Si falta el enlace local, detén los procesos y ejecuta `npm ci`.         |
| Puerto ocupado o error 502 en `/api/health`               | Comprueba la API directamente, revisa `API_PORT` y reinicia `npm run dev`. Evita arrancar dos veces el mismo servicio.          |
| Docker no responde                                        | Comprueba `docker info` y `docker compose version`. Si el puerto 5432 está ocupado cambia `POSTGRES_PORT`.                      |
| PostgreSQL rechaza el acceso tras editar el archivo local | La imagen utiliza los valores de inicialización al crear el volumen. Recupera las credenciales anteriores si ya contiene datos. |

## Próximos hitos

El Hito 2 incorporará Prisma 7, migraciones y datos iniciales. Después llegarán la consulta del grupo desde Angular, el motor de combate, la persistencia de partidas y la interfaz jugable. La aventura, la progresión, las sesiones y el despliegue quedan para etapas posteriores.
