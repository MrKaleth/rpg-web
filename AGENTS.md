# RPG Web

RPG web de gestión de grupo y combate PvE por turnos inspirado en el SRD 5.2.1 de D&D 2024. El grupo incluye al protagonista y a compañeros reclutables. La progresión de referencia es de 20 niveles y el combate se desarrolla sin tablero táctico.

Avanza por hitos hacia una primera experiencia jugable de principio a fin (vertical slice). Respeta el alcance del hito en curso. El Hito 1 solo cubre la infraestructura y la integración técnica.

## Arquitectura y límites

- Usa npm workspaces desde la raíz, con un único `package-lock.json`. Instala con `npm ci`.
- `apps/web` (`@rpg/web`) usa Angular standalone, Signals y servicios. Consume la API REST mediante HTTP. No importes el motor desde Angular ni dupliques reglas de negocio en el cliente.
- `apps/api` (`@rpg/api`) es un monolito modular NestJS. El backend tiene la autoridad sobre el estado de la partida. Importa el motor por su nombre público `@rpg/engine` y compílalo antes que la API.
- `packages/engine` (`@rpg/engine`) contiene el motor en TypeScript puro. Centraliza las exportaciones en `src/index.ts`. Mantén el motor independiente de Angular, NestJS, Prisma y cualquier infraestructura.
- Docker Compose gestiona PostgreSQL en local. Prisma 7 se incorporará en el Hito 2. La autenticación del Hito 8 usará sesiones persistentes, cookies HttpOnly, Argon2id y protección CSRF.

## Decisiones previstas para el dominio

Aplica estas decisiones al llegar al hito correspondiente.

- Separa el `Character` persistente del `Combatant` temporal. Define el contenido estático en TypeScript o JSON.
- Guarda snapshots de combate en PostgreSQL como JSONB y valídalos con Zod. Usa `version` para la concurrencia optimista y `schemaVersion` para la versión de la estructura.
- Documenta las migraciones SQL manuales que requieran las restricciones o los índices parciales.
- Diseña un motor determinista con aleatoriedad inyectable. Separa `CombatState`, `CombatAction` y `CombatEvent`. Evita Event Sourcing y lenguajes de reglas personalizados.
- La API pública prevista incluye `createCombat()`, `executeAction()`, `advanceCombat()` y `getAvailableActions()`. Limita los pasos de `advanceCombat()` para evitar bucles infinitos.
- Permite ampliar la economía de acciones con acciones adicionales y reacciones. Declara las habilidades mediante `AbilityDefinition` y distingue la definición de un efecto (`EffectDefinition`) de su instancia activa (`ActiveEffect`).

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
7. Aventura completa, recompensas y progresión.
8. Autenticación y sesiones.
9. Pruebas de integración y despliegue.
