# Persistencia narrativa en C2.2

El [diseño del piloto](narrative-graph.md) fija la historia y los contratos. La API publica `last-bell@1.1.0`. La versión `1.0.0` sigue disponible para abrir partidas y recuperar creaciones confirmadas. El piloto acaba en `refuge-secured`, con la partida activa en revisión 5 y sin más opciones.

Para ensayar la transición y preparar el despliegue futuro, sigue el [procedimiento de C2](c2-deployment.md). `db:check` ofrece siete recuentos de diagnóstico del seed clásico. La verificación de las ocho tablas, incluida `campaign_decisions`, requiere `campaign-integrity.ts full`.

## Ensayo en una copia local

Mantén la base habitual en C1. Define `NODE_ENV=development` y `POSTGRES_DB` en el proceso. Confirma la identidad real mediante `current_database()`, propietario y OID en `pg_database`, dirección y puerto del servidor, usuario y esquema. Una restauración y los datos de compatibilidad necesitan copias independientes. La instalación limpia y la integración usan otros destinos desechables.

El verificador de solo lectura toma una fotografía UTC en `REPEATABLE READ`. Guarda los JSON en una carpeta privada fuera del repositorio. Estos comandos de PowerShell parten de una copia verificada de C1 con las cuatro migraciones, una variable `$env:POSTGRES_DB` con su nombre y una ruta absoluta `$pre` para el manifiesto.

```powershell
$before = & .\node_modules\.bin\tsx.cmd apps/api/prisma/campaign-integrity.ts pre $env:POSTGRES_DB
if ($LASTEXITCODE -ne 0) { throw 'Falló la referencia previa' }
[IO.File]::WriteAllText($pre, [string]$before, [Text.UTF8Encoding]::new($false))
npm run db:migrate:deploy
if ($LASTEXITCODE -ne 0) { throw 'Falló la migración de ensayo' }
& .\node_modules\.bin\tsx.cmd apps/api/prisma/campaign-integrity.ts post $env:POSTGRES_DB $pre
if ($LASTEXITCODE -ne 0) { throw 'La copia difiere de su referencia' }
& .\node_modules\.bin\tsx.cmd apps/api/prisma/campaign-integrity.ts full $env:POSTGRES_DB
```

- `pre` captura la actividad y las proyecciones `historical` (7C, seis tablas) y `c1` (siete). Cada copia tiene su propia referencia.
- `post` compara ambas proyecciones, grupos, fichas, PK y hashes antes de cualquier prueba mutable. Exige ambos campos narrativos a SQL NULL y cero decisiones. Añade `complete` (ocho tablas).
- `full` devuelve la huella completa, también con decisiones o en una instalación limpia sin referencia anterior.

Comprueba `npm run db:migrate:status` y `npm run db:migrate:diff`. Revisa además los objetos manuales en los catálogos de PostgreSQL. La migración `20261230150000_add_narrative_graph` acepta el par de nulos SQL o un nodo con JSONB de versión numérica 1 y variables de tipo objeto. Los controles de tipo, valor y texto rechazan las escalas que JSONB conserva como `1.0` o `1.00`. El motor valida la posición completa y las reglas de cada transición. La FK compuesta asegura que el recibo pertenece a la misma cuenta y partida.

Ejecuta `npm run test:db` exclusivamente en una base desechable de integración. Define `POSTGRES_DB` en el proceso antes de cargar `.env`, por ejemplo `rpg_c22_test_local`. El nombre empieza por `rpg_`, admite hasta 63 caracteres y usa segmentos de minúsculas ASCII y dígitos separados por `_`. Un segmento completo debe ser `test`, `tests`, `integration` o `audit`.

Antes de iniciar Vitest, el runner comprueba en solo lectura el nombre, OID, usuario propietario y esquema `public`. Requiere `NODE_ENV=development`, ausencia de `PGOPTIONS` y un servidor que informe `127.0.0.1` o `::1` y el puerto configurado. Una red de contenedor que traduzca esa dirección o puerto queda fuera de esta comprobación local. Confirma la identidad y el uso exclusivo de la base antes de seleccionarla.

El trigger `campaign_decisions_append_only` rechaza cada UPDATE o DELETE, incluso si se reasigna el mismo valor. TRUNCATE queda fuera de su alcance. H8 tendrá que definir el borrado controlado de cuentas. Los ensayos conservan el trigger activo y retiran la base desechable completa tras verificar su identidad y cerrar los procesos propios.

## Decisiones y recuperación

El detalle lee la partida y los recibos ordenados en una transacción `RepeatableRead`. Valida toda la cadena sin reparar el presente. El número de recibos coincide con la revisión en el tramo de `1.1.0`. C3 deberá definir cómo contar otros comandos.

`POST /api/campaign-runs/:campaignRunId/decisions` recibe una única cabecera `Idempotency-Key` y un cuerpo con `expectedVersion` y `choiceId`. Las claves de creación y de decisión son independientes. En `ReadCommitted`, tras comprobar la propiedad, el servidor bloquea la partida con `FOR UPDATE`. Una sentencia posterior busca el recibo por cuenta y clave. Cuando la clave es nueva se comprueban edición, revisión, actividad, nodo y cadena completa antes de evaluar la opción. La actualización condicionada y el recibo comparten el mismo instante y se verifican antes del commit.

El orden reservado es `Party → CampaignRun → AdventureRun → Combat → Characters`, con personajes por UUID ascendente. Aquí solo se bloquea explícitamente `CampaignRun`. El grupo y las fichas se leen sin bloqueo explícito. PostgreSQL coordina la FK y la unicidad. Una colisión en `campaign_decisions_user_request_key_key` obliga a terminar el rollback y comprobar propiedad y recibo en una nueva lectura. La PK y el índice de revisión quedan fuera de esa recuperación.

Si se pierde la respuesta, repite la misma clave y el mismo cuerpo. Tanto la confirmación como su replay devuelven 200 y el mismo recibo. Consulta después el detalle actual, que puede haber avanzado. Un conflicto de revisión exige releer antes de elegir. El código de error identifica el caso y el mensaje es público. La [interfaz de C2.3](narrative-ui.md) conserva la intención en la pestaña y descarta las lecturas inferiores a la revisión ya confirmada.
