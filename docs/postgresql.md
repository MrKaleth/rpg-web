# Comprobar PostgreSQL en Docker Compose

Esta alternativa al [servicio nativo](../README.md#preparar-postgresql) requiere Docker y Compose con soporte para `up --wait`. La configuración de Compose se validó con `config` en el Hito 1. Las pruebas de persistencia del Hito 2 se ejecutaron con PostgreSQL nativo.

## Arranque y estado

Para seguir el [inicio rápido de C1](../README.md#inicio-rápido), usa un entorno de Compose independiente y un volumen nuevo. Define `POSTGRES_DB=rpg_c1_local` en la terminal. Cambiar esa variable por sí sola no inicializa otra base en un volumen ya poblado. Conserva los volúmenes existentes y verifica el puerto publicado antes de conectar.

Desde la raíz, con el archivo `.env` preparado y Docker iniciado, ejecuta los siguientes comandos.

```sh
docker compose config --quiet
docker compose config --images
docker compose config --volumes
npm run db:up
docker compose ps
docker compose port postgres 5432
```

Comprueba que la imagen sea [`postgres:17.12`](https://hub.docker.com/_/postgres), el volumen lógico sea `postgres_data` y el contenedor muestre `healthy`. El healthcheck ejecuta `pg_isready` dentro del contenedor. Con los valores de ejemplo el puerto publicado debe ser `127.0.0.1:5432`. Si el arranque falla, revisa `npm run db:logs`.

## Conexión y tablas

Estos comandos usan el cliente `psql` del propio contenedor. Si cambiaste `POSTGRES_USER` o `POSTGRES_DB`, sustituye los argumentos de `-U` y `-d`. Introduce la contraseña de tu archivo local cuando la pida.

```sh
docker compose exec postgres psql -h 127.0.0.1 -U rpg_local -d rpg_c1_local -W -c "SELECT current_user, current_database();"
docker compose exec postgres psql -U rpg_local -d rpg_c1_local -c "SELECT schemaname, tablename FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema');"
```

Espera el usuario y la base de datos configurados en la primera consulta. En un volumen nuevo la segunda debe devolver cero filas. Si aparecen tablas de otro proyecto, revisa la identidad del volumen antes de continuar y conserva los datos. Después de seguir el [inicio rápido](../README.md#inicio-rápido) deben aparecer las siete tablas de dominio y `_prisma_migrations`. El comando `npm run db:check` verifica la conexión desde el equipo.

## Persistencia y parada

```sh
docker volume ls --filter label=com.docker.compose.volume=postgres_data
npm run db:down
docker compose ps -a
docker volume ls --filter label=com.docker.compose.volume=postgres_data
```

El contenedor debe desaparecer y el volumen del proyecto debe seguir en ambas listas. [Compose conserva los volúmenes nombrados al ejecutar `down` sin opciones de borrado](https://docs.docker.com/reference/cli/docker/compose/down/). Para reanudar el servicio usa `npm run db:up`.
