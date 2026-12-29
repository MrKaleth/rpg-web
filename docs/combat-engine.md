# Motor de combate

`@rpg/engine` resuelve encuentros PvE por turnos en memoria. Recibe participantes, definiciones de habilidades y un proveedor de dados. Devuelve el nuevo estado y los eventos de cada transición. El estado contiene lo necesario para continuar la partida. Los eventos explican cómo se llegó al resultado.

Desde la raíz, `npm run test:engine` comprueba los tipos y ejecuta Vitest una vez. No requiere PostgreSQL, NestJS ni Angular. `npm run build:engine` genera JavaScript ESM y declaraciones de tipos en `packages/engine/dist`. Los consumidores importan desde `@rpg/engine`. El paquete conserva `getEngineInfo()` para [la consulta de salud](api.md#get-apihealth).

## Dónde está cada responsabilidad

El código de producción usa TypeScript y Zod 4 para validar entradas en ejecución e inferir tipos. Las reglas son independientes de la base de datos, HTTP, el DOM, el entorno y el reloj. El proveedor de dados es la única fuente de aleatoriedad.

| Ruta en [`packages/engine`](../packages/engine)      | Responsabilidad                                                                                       |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [`src/index.ts`](../packages/engine/src/index.ts)    | Punto de entrada público de operaciones, tipos, esquemas y constantes.                                |
| [`src/combat/`](../packages/engine/src/combat)       | Contratos de acciones, eventos y resultados. Validación y transiciones del encuentro.                 |
| [`src/schemas/`](../packages/engine/src/schemas)     | Estructura y coherencia de los participantes, habilidades, efectos y estados.                         |
| [`src/abilities/`](../packages/engine/src/abilities) | Opciones legales, objetivos, costes y ejecución de los efectos de una habilidad.                      |
| [`src/rules/`](../packages/engine/src/rules)         | Atributos, competencia, ataques y salvaciones.                                                        |
| [`src/effects/`](../packages/engine/src/effects)     | Aplicación, renovación y duración de modificadores temporales.                                        |
| [`src/ai/`](../packages/engine/src/ai)               | Elección de la acción enemiga a partir de las opciones legales.                                       |
| [`src/dice/`](../packages/engine/src/dice)           | Validación de expresiones y tiradas mediante `DiceRoller`.                                            |
| [`tests/`](../packages/engine/tests)                 | Pruebas, ejemplos de contenido en `fixtures/` y utilidades en `helpers/`. Todo queda fuera de `dist`. |

## Participantes y estado

El `Character` de [la base de datos](database.md) conserva identidad y progresión entre encuentros. Prepara un `CombatantInput` por participante con sus puntos de golpe (HP), atributos, clase de armadura (CA), nivel, competencias en salvaciones, habilidades y recursos. `createCombat` construye cada `Combatant` temporal y añade la iniciativa, el bonificador de competencia, la economía de acciones y los efectos activos.

El `id` identifica una instancia dentro del combate. `source` conserva su origen. Un `CHARACTER` lleva `characterId` y `classId`. Un `ENEMY` lleva `enemyId`. Por ejemplo, `goblin('g1')` y `goblin('g2')` pueden compartir `enemyId` y recibir daño por separado. Los identificadores son cadenas independientes del formato de almacenamiento.

Al crear el encuentro debe quedar al menos un participante con HP por bando. El dominio general de combate admite niveles del 1 al 20. La [progresión](character-progression.md) y los perfiles de personaje persistibles admiten 1 y 2. Las capacidades deben coincidir exactamente con la clase y el nivel del snapshot. Los atributos y la CA base aceptan enteros positivos hasta 32 767 y los ajustes temporales admiten valores enteros distintos de cero con la misma cota en valor absoluto. Son límites de entrada para mantener acotada la aritmética. Los identificadores deben incluir algún carácter distinto de un espacio en blanco. La clave `__proto__` queda reservada para evitar que se pierdan datos al copiar diccionarios.

| Campo de `CombatState` | Significado                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| `schemaVersion`        | Versión de la estructura. La actual es `1`.                                                      |
| `round`                | Ronda actual, empezando en 1.                                                                    |
| `phase`                | Fase que determina qué operación procede.                                                        |
| `initiativeOrder`      | Identificadores ordenados, incluidos los incapacitados.                                          |
| `turnIndex`            | Posición actual desde 0. El actor es `combatants[initiativeOrder[turnIndex]]`.                   |
| `combatants`           | Diccionario de instancias por `id`. Cada una pertenece a `PLAYER` o `ENEMY`.                     |
| `outcome`              | `null` durante la partida. Al terminar vale `VICTORY` o `DEFEAT` desde la perspectiva del grupo. |

Trata los datos de entrada como inmutables, incluidas las colecciones anidadas. Al actualizar el estado, el motor copia las ramas que cambian y puede compartir las demás. Por ejemplo, aplicar daño requiere sustituir al objetivo en el diccionario y permite reutilizar sus atributos. Para encadenar operaciones, pasa el `state` devuelto por la anterior. La prueba de [combates completos](../packages/engine/tests/battles.spec.ts) congela las entradas y comprueba que la misma secuencia reproduce resultados y eventos.

## API y contratos

`CombatContext` agrupa el catálogo `abilities`, indexado por identificador, y `dice`. Se pasa a las operaciones de combate. El llamador elige qué contenido y qué proveedor utilizar.

| Operación                               | Resultado                                                                                                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createCombat(participants, context)`   | Valida participantes y referencias, tira la iniciativa e inicia la ronda 1 en `TURN_START`.                                                                         |
| `advanceCombat(state, context)`         | Procesa fases automáticas hasta `AWAITING_ACTION` o `FINISHED`. En una fase estable devuelve el mismo estado lógico y `events: []`.                                 |
| `getAvailableActions(state, context)`   | Devuelve `CombatAction[]` con una entrada por intención legal, incluido `END_TURN`. Fuera de una decisión válida devuelve `[]`. Consultar el menú no consume dados. |
| `executeAction(state, action, context)` | Valida otra vez la intención del jugador activo, la resuelve y decide si quedan opciones o termina el turno o el encuentro.                                         |

### Transición entre encuentros

[`transitionParty(snapshot)`](../packages/engine/src/adventure/encounter-transition.ts) devuelve un `PartyTransition` sin contexto ni tiradas. Valida el snapshot de victoria y rechaza personajes repetidos con `INVALID_COMBAT_STATE`. En caso de éxito, `players` contiene copias de las entradas de los jugadores, identificadas por `source.characterId`. Conserva los HP positivos y los recursos, incluso los agotados. Los caídos pasan a 1 HP. Emplea la CA base y deja atrás iniciativa, efectos y economía de acciones.

El servidor verifica que la [aventura](adventure-flow.md) siga activa y tenga otro encuentro. Combina las entradas con los enemigos nuevos y llama a `createCombat` y `advanceCombat`. La iniciativa y las acciones automáticas pueden cambiar los HP antes de la primera decisión. El abandono pertenece a la persistencia y conserva intacto el último snapshot estable.

### Intenciones y resultados

`CombatAction` admite `{ type: 'END_TURN', actorId }` para pasar y `{ type: 'USE_ABILITY', actorId, abilityId, targetIds }` para usar una habilidad. `combatActionSchema` valida la forma estricta. El motor calcula costes, tiradas y cambios de HP. La acción carece de campos para imponer esos resultados.

Las tres operaciones que producen transiciones devuelven un `CombatResult`. Comprueba `ok` antes de acceder al resto.

- Con `ok: true` recibes `state` y la lista ordenada `events` de esa operación.
- Con `ok: false` se obtiene `error.code`. Conserva el estado anterior. Una intención rechazada en la validación deja intactos acciones, recursos y dados. Un fallo durante la resolución tampoco publica un estado parcial. El motor no rebobina las tiradas ya pedidas al proveedor externo.

Por ejemplo, `INVALID_COMBAT_PHASE` indica que la fase impide actuar y `NOT_ACTOR_TURN` indica que le corresponde a otro participante. `INVALID_TARGET` e `INSUFFICIENT_RESOURCES` permiten volver a consultar el menú. Un `INVALID_DICE_RESULT` exige revisar el proveedor. Los [códigos de dominio](../packages/engine/src/combat/combat-result.ts) se mantienen independientes del transporte. Los errores de programación inesperados se propagan para poder diagnosticarlos.

### Hechos del encuentro

Cada [`CombatEvent`](../packages/engine/src/combat/combat-event.ts) se distingue por `type` y aporta los datos propios del hecho.

- `INITIATIVE_ROLLED`, `ROUND_STARTED`, `TURN_STARTED` y `TURN_ENDED` sitúan al participante en el orden de juego.
- `ABILITY_USED` identifica actor, habilidad y objetivos resueltos. `RESOURCE_SPENT` indica cantidad gastada y saldo.
- `ATTACK_ROLLED` y `SAVING_THROW_ROLLED` incluyen dado, modificador, total y resultado contra la CA o CD.
- `DAMAGE_DEALT` y `HEALING_APPLIED` informan de tiradas, cantidad efectiva y HP restantes. `COMBATANT_DEFEATED` se emite una sola vez al pasar a 0 HP.
- `EFFECT_APPLIED` describe el modificador aplicado o renovado. `EFFECT_EXPIRED` identifica la instancia que agota su duración.
- `COMBAT_ENDED` indica el resultado final. Las llamadas siguientes a `advanceCombat` no repiten este evento.

## Máquina de estados

```mermaid
stateDiagram-v2
    [*] --> TURN_START
    TURN_START --> TURN_START: omitir incapacitado
    TURN_START --> AWAITING_ACTION: jugador
    TURN_START --> RESOLVING_ACTION: enemigo
    AWAITING_ACTION --> RESOLVING_ACTION: usar habilidad
    AWAITING_ACTION --> TURN_END: pasar
    RESOLVING_ACTION --> TURN_END: sin acciones o sin opciones
    RESOLVING_ACTION --> FINISHED: bando incapacitado
    TURN_END --> TURN_START: siguiente participante
    FINISHED --> [*]
```

1. Al **iniciar el turno**, el motor omite al incapacitado y conserva su posición. Un participante con HP recupera una acción principal en `actionEconomy.actions`. Si pertenece al grupo, el motor espera la decisión del jugador. Un enemigo puede actuar antes que todo el grupo si gana la iniciativa.
2. Para **elegir una acción**, la IA busca la primera habilidad legal del repertorio que cause daño o aplique un modificador negativo a rivales. Para un solo objetivo elige al personaje con menos HP positivos y desempata por iniciativa. Sin opción ofensiva pasa el turno. Usa las mismas intenciones y reglas de ejecución que el jugador.
3. Antes de **resolver la acción**, el motor valida actor, habilidad, objetivos y costes. Cada uso consume una acción y, si corresponde, un recurso una sola vez, incluso si falla o afecta a varios objetivos. Se resuelven todos los efectos antes de evaluar el desenlace.
4. El **combate termina** en victoria si todos los enemigos quedan incapacitados o en derrota si cae todo el grupo. `FINISHED` limpia los modificadores temporales sin simular expiraciones y cierra la partida de inmediato. El motor rechaza nuevas acciones con `COMBAT_ALREADY_FINISHED`.
5. Si continúa el encuentro, el motor comprueba si quedan acciones y opciones legales antes de **cerrar el turno**. Con la economía actual, usar una habilidad o pasar deja `TURN_END`. La siguiente llamada a `advanceCombat` procesa las duraciones, cierra el turno y avanza el índice. Al volver al principio incrementa la ronda.

Cada llamada a `advanceCombat` admite **100 pasos automáticos** (`MAX_ADVANCE_STEPS`). Cada inicio de turno, incluso si se omite, cada resolución de IA y cada fin de turno cuentan un paso. Así, 33 turnos enemigos completos consumen 99 pasos y el inicio de turno del jugador cabe en el paso 100. Si hace falta un paso 101, se devuelve `MAX_ADVANCE_STEPS_EXCEEDED` sin publicar la transición parcial. [Las pruebas de turnos](../packages/engine/tests/turns.spec.ts) cubren ambos límites.

## Ejemplo de una acción de principio a fin

Este ejemplo de Vitest usa rutas relativas a [`packages/engine/tests`](../packages/engine/tests). Las [habilidades y participantes](../packages/engine/tests/fixtures/combat.ts) y el proveedor controlado son exclusivos de las pruebas. `unwrap` comprueba `ok` y falla la prueba si recibe un error de dominio.

```ts
import { expect, it } from 'vitest';
import {
  advanceCombat,
  createCombat,
  executeAction,
  getAvailableActions,
  type CombatAction,
} from '../src/index.js';
import { abilities, dario, goblin } from './fixtures/combat.js';
import { unwrap } from './helpers/combat.js';
import { SequenceDiceRoller } from './helpers/sequence-dice-roller.js';

it('resolves a sword attack against a goblin', () => {
  // Dos iniciativas, un ataque y un dado de daño.
  const dice = new SequenceDiceRoller([18, 5, 10, 3]);
  const context = { abilities, dice };
  const initial = unwrap(createCombat([dario, goblin()], context));
  const turn = unwrap(advanceCombat(initial.state, context));

  // El jugador elige del menú sin adelantar la secuencia de dados.
  const action: CombatAction = {
    type: 'USE_ABILITY',
    actorId: 'dario',
    abilityId: 'slash',
    targetIds: ['goblin'],
  };
  expect(getAvailableActions(turn.state, context)).toContainEqual(action);
  expect(dice.consumed).toBe(2);

  const result = unwrap(executeAction(turn.state, action, context));
  expect(result.events).toMatchObject([
    { type: 'ABILITY_USED', actorId: 'dario', abilityId: 'slash', targetIds: ['goblin'] },
    { type: 'ATTACK_ROLLED', roll: 10, modifier: 5, total: 15, armorClass: 13, hit: true },
    { type: 'DAMAGE_DEALT', rolls: [3], modifier: 3, amount: 6, remainingHp: 1 },
  ]);
  expect(result.state).toMatchObject({
    round: 1,
    phase: 'TURN_END',
    outcome: null,
    combatants: { dario: { actionEconomy: { actions: 0 } }, goblin: { currentHp: 1 } },
  });
  expect(turn.state.combatants['goblin'].currentHp).toBe(7);
  dice.assertExhausted();
});
```

Dario gana la iniciativa con `18 + 1 = 19` frente a `5 + 2 = 7`. `createCombat` emite dos `INITIATIVE_ROLLED` y un `ROUND_STARTED`. `advanceCombat` emite `TURN_STARTED`. El espadazo suma Fuerza y competencia al ataque (`10 + 3 + 2 = 15`) y solo Fuerza al daño (`3 + 3 = 6`). El trasgo conserva 1 HP de sus 7 iniciales. Para continuar habría que proporcionar las tiradas del enemigo y llamar a `advanceCombat` con `result.state`. La prueba se detiene justo antes de `TURN_ENDED`.

## Tiradas y reglas matemáticas

`DiceRoller.roll(sides)` entrega un entero entre 1 y `sides`, ambos incluidos. Una expresión como `{ count: 2, sides: 6 }` representa 2d6. Se admiten de 1 a 100 dados de 2 a 1000 caras, con ambos campos enteros. [`SequenceDiceRoller`](../packages/engine/tests/helpers/sequence-dice-roller.ts) acepta valores o pares `{ sides, value }` para comprobar también las caras solicitadas. Detecta agotamiento y resultados fuera de rango. `assertExhausted()` detecta tiradas pendientes.

Para reproducir el encuentro conserva el orden de entrada, las definiciones y las decisiones, y proporciona la misma secuencia desde el mismo punto. La iniciativa se tira en orden de entrada. Las habilidades resuelven primero los d20 de los objetivos en orden de iniciativa, después los efectos en orden de definición.

| Cálculo                  | Regla                                                                                                                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Modificador de atributo  | `floor((puntuación - 10) / 2)`. Una puntuación de 9 da −1.                                                                                                                                   |
| Competencia              | `2 + floor((nivel - 1) / 4)`. Sube de +2 a +6 en los niveles 1, 5, 9, 13 y 17.                                                                                                               |
| Iniciativa               | 1d20 + modificador de Destreza. Gana el total mayor. Desempatan la Destreza más alta y después el `id` en orden lexicográfico ascendente.                                                    |
| Ataque                   | 1d20 + modificador del atributo + competencia + ajustes de ataque. Impacta al igualar o superar la clase de armadura (CA) efectiva. Un 1 natural falla y un 20 natural impacta y es crítico. |
| Clase de dificultad (CD) | 8 + competencia del lanzador + modificador de su atributo de lanzamiento.                                                                                                                    |
| Salvación                | 1d20 + modificador del atributo del objetivo + competencia si la tiene + ajustes de salvación. Un total igual o superior a la CD tiene éxito. El 1 y el 20 naturales siguen la misma regla.  |

## Habilidades, recursos y efectos

Una `AbilityDefinition` especifica identidad, nombre, descripción, categoría, `actionCost`, `resourceCost`, `targeting`, `resolution` y una lista ordenada de `effects`. Todos comparten objetivos y resolución. Con `AUTOMATIC` se aplican directamente. `ATTACK` usa el atributo declarado para atacar. `SAVING_THROW` distingue el atributo del lanzador del que utiliza cada objetivo para salvarse.

- `SINGLE_ALLY` y `SINGLE_ENEMY` requieren exactamente un identificador en `targetIds`. Un aliado puede ser el propio actor.
- `SELF`, `ALL_ALLIES` y `ALL_ENEMIES` requieren `targetIds: []`. El motor calcula los destinatarios. Los incapacitados quedan excluidos de todas las selecciones.
- `actionCost` vale `ACTION`. `resourceCost` vale `null` o indica `resourceId` y `amount`. Cada recurso tiene `current` entre 0 y `max`. Por ejemplo, `heal` consume una unidad de `spell_slot_1`. No hay regeneración automática.

`EffectDefinition` describe qué hace la habilidad. Solo un modificador temporal crea un `ActiveEffect` en `combatant.effects`.

- `DAMAGE` suma a los dados de daño el modificador de `modifierFrom` si se indica. Un crítico duplica los dados y suma el modificador fijo una vez. Un efecto colectivo tira el daño base una vez y comparte también los dados adicionales entre críticos. Si todos los ataques fallan o todos los objetivos evitan el daño, se omite la tirada. En habilidades con salvación, `onSave` es obligatorio. Al superarla, `HALF` divide el daño entre dos redondeando hacia abajo y `NONE` lo anula. Los HP nunca bajan de cero.
- `HEAL` tira la curación por objetivo y suma el modificador indicado, con límite en `maxHp`. Tanto el daño como la curación tienen mínimo cero. Los eventos informan del cambio efectivo.
- `STAT_MODIFIER` ajusta `ARMOR_CLASS`, `ATTACK_BONUS` o `SAVING_THROW_BONUS` sin alterar el valor base. Una salvación superada evita la penalización. El cálculo efectivo suma los valores activos a la base.

La instancia guarda `abilityId`, `sourceId`, `stat`, `value`, `remainingTurns` y `skipNextEnd`. Su `id` se deriva de `JSON.stringify([targetId, abilityId, stat])`. Repetir la misma habilidad sobre la misma estadística del mismo objetivo renueva la duración y reemplaza el valor. Dos habilidades distintas sí se acumulan.

La duración baja al terminar cada turno completo del afectado. Si Lyra se protege durante su propio turno, `skipNextEnd` evita descontar ese final. Mantiene sus dos turnos completos. Al terminar el primero queda uno y al terminar el segundo el motor retira el efecto y emite `EFFECT_EXPIRED`. Las [pruebas de efectos](../packages/engine/tests/effects.spec.ts) comparan los ataques recibidos antes y después de expirar.

## Estado interno y snapshot persistible

`CombatState` admite las fases transitorias `TURN_START`, `RESOLVING_ACTION` y `TURN_END`. Antes de guardar una partida, llama una vez a `advanceCombat` y comprueba que el resultado sea correcto. `combatSnapshotSchema` admite exclusivamente los puntos estables `AWAITING_ACTION` y `FINISHED`.

```ts
import { combatSnapshotSchema } from '@rpg/engine';

function readSnapshot(value: unknown) {
  const result = combatSnapshotSchema.safeParse(value);
  if (!result.success) throw new Error('Invalid combat snapshot');
  return result.data;
}
```

Zod comprueba la estructura estricta, la versión, los enteros, los límites de HP y recursos, los identificadores, la iniciativa, los efectos y la economía de acciones. En `AWAITING_ACTION` debe haber un jugador activo con HP y una acción, con ambos bandos aún capaces de actuar. En `FINISHED` el resultado debe coincidir con el único bando superviviente y los efectos deben estar limpios.

Las operaciones del motor comprueban además que cada habilidad del repertorio exista en el catálogo, que su definición sea válida y que cada modificador activo corresponda a una estadística y duración admitidas. La instancia conserva el valor aplicado hasta que se renueve o expire. Al reanudar, usa las mismas definiciones para reproducir los resultados.

El snapshot contiene datos JSON. El catálogo, los dados, el historial y los servicios permanecen fuera. Para reanudar, valida el JSON y vuelve a proporcionar el contexto. `schemaVersion` identifica la forma del JSON y rechaza versiones desconocidas. La columna `version` de [persistencia](database.md) se reserva para concurrencia optimista y queda fuera de `CombatState`. El Hito 4 carece de escritura en base de datos y de migraciones entre formatos.

## Cómo ampliar el contenido

### Añadir una habilidad con efectos ya admitidos

1. Define la habilidad y valida su forma con `abilityDefinitionSchema`. Por ejemplo, en las pruebas se puede derivar una protección de grupo de la habilidad existente.
2. Regístrala con una clave igual a su `id` y añade el identificador al repertorio del participante. Si necesita recursos, declara sus valores iniciales en `resources`.
3. Comprueba el menú, el consumo y los efectos con dados controlados. En este ejemplo la intención lleva `targetIds: []` y el motor protege a todos los aliados capaces de actuar.

```ts
import { abilityDefinitionSchema } from '../src/index.js';
import { abilities, lyra } from './fixtures/combat.js';

const shelter = abilityDefinitionSchema.parse({
  ...abilities.protect,
  id: 'shelter',
  name: 'Refugio',
  description: 'Aumenta la CA del grupo en 2 durante dos turnos completos de cada aliado.',
  targeting: 'ALL_ALLIES',
});
const catalog = { ...abilities, [shelter.id]: shelter };
const caster = { ...lyra, abilities: [...lyra.abilities, shelter.id] };
```

Usa `caster` entre los participantes y `catalog` como `context.abilities`. La nueva habilidad reutiliza el modificador temporal de CA y la selección colectiva de aliados.

### Añadir un tipo de efecto

1. Amplía la unión discriminada de `EffectDefinition` en `src/schemas/ability.ts`. Define qué datos requiere y con qué resoluciones es compatible.
2. Implementa el cálculo en `rules/` o la gestión temporal en `effects/` y conecta el caso en `abilities/resolve-ability.ts`. Reutiliza los objetivos y costes del uso completo. Si afecta a la selección de la IA, ajusta `ai/choose-action.ts`.
3. Describe los hechos nuevos en `CombatEvent`. Si introduce estado persistente, actualiza el esquema, define las reglas de duración y limpieza y evalúa si cambia `schemaVersion`.
4. Prueba entradas inválidas, orden de eventos, combinación con otros efectos, consumo exacto de dados, inmutabilidad y continuidad tras serializar.

## Alcance de las reglas

El combate adapta la referencia de D&D a un encuentro sin tablero. Se supone competencia con todas las habilidades de ataque asignadas. A 0 HP el participante queda incapacitado hasta el final. Quedan fuera las salvaciones contra muerte, la resurrección, la ventaja y desventaja, las resistencias, la concentración, los descansos y el sistema completo de clases y equipo. El contenido de pruebas sirve para ejercitar las reglas. La API pública añade `getLevelProgress`, `calculateLevelUp` y `getClassResources`. El servidor coordina la concesión y guarda los resultados de esas reglas puras.

Para incorporar acciones adicionales se podría ampliar `ActionEconomy` y `actionCost`, actualizar la comprobación y el gasto centralizados y volver al menú mientras queden opciones legales. Una reacción requeriría además definir cuándo puede interrumpir una resolución, quién puede decidir y cómo reanudarla. El Hito 4 solo implementa la acción principal y la posibilidad de pasar.
