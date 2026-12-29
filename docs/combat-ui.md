# Combate en Angular

Puedes jugar el entrenamiento y los encuentros de la [guarida](adventure-flow.md) desde [`/combat`](http://localhost:4200/combat). El servidor resuelve una decisión completa, incluidos los turnos automáticos, y guarda el resultado antes de responder. Angular puede dedicar varios segundos a contar lo sucedido. Si cierras la pestaña en mitad de la animación, la partida ya está en el punto que confirmó el servidor.

## Jugar un entrenamiento

1. Prepara la base según el [inicio rápido](../README.md#inicio-rápido). Desde la raíz, ejecuta `npm run db:check` y `npm run dev`.
2. En la página inicial elige **Ver mi grupo** y después **Entrenamiento**. Si hay una partida activa, continuarás desde la última decisión confirmada. En caso contrario, pulsa **Iniciar combate**.
3. Sigue el indicador de turno en la iniciativa. Para atacar, elige una habilidad como **Espadazo** y pulsa sobre uno de los enemigos destacados. Esa pulsación envía la orden.
4. Si el turno corresponde a Lyra, prueba **Curación**. Selecciona un aliado y revisa el coste antes de confirmar. Con Aldren, **Explosión arcana** permite confirmar el ataque colectivo de una vez. Puedes cambiar de habilidad, cancelar o pulsar Escape antes del envío.
5. Durante la secuencia, prueba **×2** u **Omitir**. En el registro, despliega una tirada y compara el total del ataque con la clase de armadura (CA). Recarga la página para continuar con los mismos puntos de golpe (HP), recursos y turno, sin repetir la orden.
6. Sigue eligiendo acciones hasta la victoria o la derrota. **Mi grupo** permite salir en cualquier momento. Tras el desenlace, **Iniciar otro combate** reemplaza la partida mostrada. Para volver a consultar ese resultado, conserva antes su dirección completa.

## Arquitectura

Angular carga [la página de combate](../apps/web/src/app/features/combat/pages/combat-page/) bajo demanda mediante el [router](../apps/web/src/app/app.routes.ts). Los [modelos de Angular](../apps/web/src/app/features/combat/models/combat.model.ts) describen el [contrato REST](api.md#combates-de-entrenamiento) y los tipos de presentación. El navegador recibe únicamente los datos públicos de la API. Las reglas, la IA, las tiradas y la persistencia se ejecutan en el servidor.

```mermaid
flowchart TD
    Router["Angular Router"] --> Page["CombatPage"]
    Page -->|intenciones| Store["CombatStore"]
    Store -->|fase y acciones| Page
    Store -->|lectura o escritura| Client["CombatApiService"]
    Client <-->|HTTP /api/combats| API["NestJS"]
    Client -->|respuesta| Store
    Store -->|play o sync| Player["CombatPlaybackService"]
    Player -->|eventos| Presenter["presentEvents"]
    Presenter -->|pasos y mensajes| Player
    Player -->|escena, indicador y registro| Page
    Page -->|inputs| View["Iniciativa, tarjetas, acciones y registro"]
    View -->|outputs| Page
```

| Pieza                                                                                              | Responsabilidad                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CombatPage`                                                                                       | Observa los cambios de `id`, conecta los componentes y coordina navegación, foco y presentación de cada fase. Declara `CombatStore` y `CombatPlaybackService` juntos en `providers`.                                |
| [Componentes](../apps/web/src/app/features/combat/components/)                                     | La iniciativa respeta el orden recibido. Las tarjetas muestran a cada participante y permiten elegir objetivos. El panel recoge decisiones y confirmaciones. El registro conserva las entradas de la sesión visual. |
| [`CombatApiService`](../apps/web/src/app/features/combat/data-access/combat-api.service.ts)        | Adaptador de `HttpClient` compartido en la raíz y sin partida en memoria. Usa rutas relativas, traduce el 204 de `/active` a `null` y limita las escrituras a los campos aceptados por la API.                      |
| [`CombatStore`](../apps/web/src/app/features/combat/state/combat.store.ts)                         | Guarda la respuesta confirmada, deriva las opciones, valida la selección frente al menú, bloquea envíos, coordina la reproducción y dirige las lecturas de recuperación.                                            |
| [`CombatPlaybackService`](../apps/web/src/app/features/combat/playback/combat-playback.service.ts) | Gestiona la escena temporal, el avance de los pasos, el reloj, la velocidad, el registro y la sincronización final. Su vida coincide con la de la página.                                                           |
| [`presentEvents`](../apps/web/src/app/features/combat/playback/combat-event-presenter.ts)          | Función pura que agrupa eventos compatibles y prepara los mensajes, los detalles, los indicadores y la duración de cada paso.                                                                                       |
| [`snapshot` y `project`](../apps/web/src/app/features/combat/playback/combat-display.ts)           | La primera copia la parte visible del estado confirmado. La segunda aplica un hecho explícito a la proyección sin mutar el original.                                                                                |

Cada llamada del cliente HTTP devuelve una operación que se comparte mediante `share` y `AsyncSubject`. Varias suscripciones al mismo observable reciben el mismo resultado o error. Cuando la última suscripción se cancela antes de completarse, Angular puede cancelar la petición. Una llamada posterior al método crea una operación nueva. La protección frente a dos clics distintos pertenece al store.

## Tres estados y una garantía

| Estado            | Qué contiene                                                                                                                                                                                     | Cuándo cambia                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `confirmedCombat` | El último `CombatResponse`, con identificador, versión, encuentro, estado, acciones y eventos. Se trata como inmutable.                                                                          | En cuanto llega una respuesta válida. Un error de acción no incrementa la versión.                |
| `displayState`    | Una copia independiente de la ronda, el actor, el orden y los participantes visibles. Las señales `cue` y `message` aportan el indicador y el mensaje del paso actual.                           | Al recuperar, al proyectar cada paso y al sincronizar el final.                                   |
| `uiState`         | Fase visual y datos válidos para esa fase, como selección, aviso, error o lectura que se puede reintentar. La velocidad está en el reproductor y el despliegue del registro es local a la vista. | Al navegar, elegir, enviar, recibir respuesta, finalizar una secuencia o recuperarse de un error. |

**Invariante de sincronización.** En `ready` y `finished`, cada dato de dominio visible coincide con la última respuesta confirmada para ese combate. Para garantizarlo, el reproductor reconstruye la escena completa desde la respuesta antes de devolver el control. Las señales calculadas, como `canAct` y `canConfirm`, dependen de la fase y de las opciones confirmadas. La siguiente petición siempre utiliza `confirmedCombat.version`.

La [fase del motor](combat-engine.md#máquina-de-estados) que cruza HTTP solo puede ser `AWAITING_ACTION` o `FINISHED`. La fase visual describe la tarea del navegador. Por ejemplo, aunque el servidor entregue `FINISHED`, la pantalla permanece en `replaying` mientras se representa el último ataque. Así se evita anunciar el desenlace antes de que ocurra en pantalla.

```mermaid
stateDiagram-v2
    [*] --> loading
    loading --> idle: Sin combate ni aventura activos
    loading --> ready: GET activo o por ID
    loading --> finished: GET por ID terminado
    loading --> error: enlace o lectura fallidos
    idle --> submitting: iniciar
    finished --> submitting: iniciar otro
    ready --> submitting: decisión válida
    submitting --> replaying: POST con eventos
    submitting --> ready: sin eventos o rechazo 422
    submitting --> finished: final sin eventos
    replaying --> ready: sincronización con partida activa
    replaying --> finished: sincronización con desenlace
    submitting --> syncing: conflicto recuperable o resultado incierto
    submitting --> error: petición rechazada
    ready --> syncing: actualizar tras rechazo
    error --> syncing: reintentar lectura
    syncing --> idle: sin combate activo
    syncing --> ready: partida activa
    syncing --> finished: partida terminada
    syncing --> error: lectura fallida o aventura incompatible
```

Al cambiar a otro identificador comienza una nueva carga desde cualquier fase. En `loading` se espera la consulta inicial. Durante `submitting`, `replaying` y `syncing` se bloquean las decisiones. La velocidad, el registro y la salida siguen disponibles durante la partida. Solo `replaying` admite **Omitir**.

## Creación, enlaces y F5

| Entrada u operación     | Petición                              | Consecuencia                                                                                                                                                                                    |
| ----------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/combat`               | `GET /api/combats/active`             | Un 204 lleva a consultar la aventura activa. Entre encuentros se ofrece volver a ella. Sin intento activo se ofrece entrenamiento. Un 200 carga directamente la partida y añade su ID a la URL. |
| `/combat?id=<combatId>` | `GET /api/combats/:combatId`          | Se valida el UUID antes de consultar. Una partida terminada conserva su desenlace. Un enlace inválido o sin acceso ofrece volver a `/combat` o `/party`.                                        |
| Iniciar o repetir       | `POST /api/combats` con `{}`          | El 201 aporta la primera decisión o el resultado y los hechos de apertura. Se mantiene el resultado anterior mientras llega la nueva respuesta.                                                 |
| Jugar                   | `POST /api/combats/:combatId/actions` | El 200 confirma una revisión con toda la resolución automática hasta el siguiente punto estable.                                                                                                |

El store registra el nuevo ID antes de llamar a `Router.navigate` con `replaceUrl: true`. Cuando la misma instancia de página vuelve a observar ese valor, lo reconoce y evita otra consulta. El historial conserva una sola entrada para esa sustitución. Si el usuario navega a un ID distinto, la página puede reutilizarse. El store cancela las suscripciones pendientes, invalida la reproducción y limpia selección, escena y registro.

Ambos GET devuelven `events: []`. F5 lee directamente la revisión persistida, incluso si se interrumpió la reproducción después de recibir el POST. Los cambios de vida y recursos permanecen. La velocidad y el historial de tiradas solo viven en la página. El navegador no guarda el combate en almacenamiento local.

### Entrada desde aventuras y salida del encuentro

Tras iniciar o continuar desde `/adventures` la respuesta llega por [`NavigationExtras.info`](adventure-flow.md#interfaz-y-recuperación). El combate abre con sus eventos de iniciativa sin un segundo GET. La interfaz espera a terminar u omitir la reproducción antes de mostrar el desenlace. La primera victoria de la guarida enlaza a la transición manual y la última al resultado. Consultar un encuentro anterior nunca permite repetir la continuación.

El botón **Abandonar aventura** abre un diálogo con foco en **Seguir jugando**. Escape cancela. La confirmación envía el último ID y revisión confirmados. Un combate `ABANDONED` permanece terminal aunque su snapshot conserve una decisión pendiente. La ilustración del jefe usa `source.enemyId` y conserva el goblin original para la patrulla.

## Cómo se construye una decisión

`availableActions` incluye una entrada por intención legal. El menú agrupa las de tipo `USE_ABILITY` por `abilityId` y conserva las opciones originales para comprobar el destino. `ability.actionCost` vale `ACTION`. El coste adicional viene de `ability.resourceCost`, que puede ser `null` o incluir `resourceId` y `amount`.

| Datos de la opción                                   | Interacción                                                                                                                       | `targetIds` enviado               |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `SINGLE_ALLY` o `SINGLE_ENEMY` sin recurso adicional | Elegir expresamente un objetivo ofrecido, incluso si solo queda uno. Ese gesto envía la opción.                                   | El único ID de la opción elegida. |
| Individual con coste                                 | Marcar el objetivo, revisar el consumo y confirmar. Se puede cambiar el destinatario.                                             | El único ID confirmado.           |
| `ALL_ALLIES` o `ALL_ENEMIES`                         | Destacar el bando indicado y confirmar una vez. El resaltado comunica el alcance. El servidor decide los destinatarios efectivos. | `[]`                              |
| `SELF`                                               | Destacar al actor y confirmar.                                                                                                    | `[]`                              |
| `END_TURN`                                           | Confirmar en línea si hay alternativas. Si es la única opción, la pulsación basta.                                                | La propiedad se omite.            |

La selección se descarta al enviar, cambiar de habilidad, cancelar, sincronizar o cambiar de combate. La presencia de una confirmación depende del alcance y del coste, sin consultar nombres de clases o habilidades.

```mermaid
sequenceDiagram
    actor J as Jugador
    participant P as Página
    participant S as Store
    participant A as API
    participant R as Reproductor
    J->>P: Elige una decisión válida
    P->>S: Objetivo o confirmación
    S->>S: Comprobar menú y pasar a submitting
    S->>A: POST con expectedVersion y action
    Note over P,R: La escena anterior permanece visible
    A-->>S: Estado confirmado y eventos
    S->>S: Sustituir confirmedCombat
    alt Hay eventos
        S->>R: Pasar a replaying e iniciar secuencia
        loop Pasos pendientes
            R-->>P: Escena temporal, mensaje y registro
        end
    else Sin eventos
        S->>R: Sincronizar directamente
    end
    R->>R: Copiar la escena confirmada
    R-->>S: Finalización
    S-->>P: ready o finished
```

El bloqueo empieza antes de suscribirse al POST. Los controles y los métodos del store consultan la fase. Una segunda activación no puede enviar otra decisión mientras se resuelve la primera. El cliente HTTP conserva únicamente `expectedVersion` y `action`. Para habilidades incluye `type`, `abilityId` y `targetIds`. Para pasar, la acción es exactamente `{ "type": "END_TURN" }`. El servidor obtiene al actor del estado guardado.

## De los eventos a la escena

El presentador recorre los eventos en orden y genera pasos que contienen hechos, líneas narrativas, un mensaje, un indicador y una duración. El reproductor aplica los hechos a la proyección y publica las líneas al alcanzar cada paso. Los tiempos a ×1 se centralizan en `durations`. Una duración cero permite avanzar en el mismo ciclo.

| `CombatEvent.type`    | Datos y representación                                                                                                                                               |       ms a ×1 |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------: |
| `INITIATIVE_ROLLED`   | Se agrupan las tiradas contiguas en una presentación. El registro conserva `roll`, `modifier` y `total` de cada participante. El orden procede de `initiativeOrder`. | 400 por grupo |
| `ROUND_STARTED`       | Cambia la ronda visible a `round` y añade un encabezado narrativo.                                                                                                   |           300 |
| `TURN_STARTED`        | `actorId` y `round` actualizan el indicador de turno y la ronda.                                                                                                     |           250 |
| `ABILITY_USED`        | Se destaca al actor y se nombran la habilidad y los destinatarios resueltos en `targetIds`.                                                                          |           350 |
| `RESOURCE_SPENT`      | Se registra `amount` y se muestra `remaining` en el recurso indicado. Se agrupa con el uso anterior.                                                                 |             0 |
| `ATTACK_ROLLED`       | `hit` y `critical` distinguen impacto, fallo y crítico. El detalle compara `roll`, `modifier` y `total` con `armorClass`.                                            |           250 |
| `SAVING_THROW_ROLLED` | Se muestra el resultado `success` para el atributo `attribute` y el detalle del d20 contra la dificultad `dc`.                                                       |           250 |
| `DAMAGE_DEALT`        | Aparece la pérdida efectiva `amount` y los HP pasan a `remainingHp`. El detalle incluye dados, modificador, tipo de daño y reducción si `halved` lo indica.          |           450 |
| `HEALING_APPLIED`     | Se muestra la recuperación `amount` y se fija `remainingHp`. Los dados y el modificador quedan en el detalle.                                                        |           450 |
| `EFFECT_APPLIED`      | El indicador se añade o renueva por `effect.id` con el atributo, valor y `remainingTurns` recibidos.                                                                 |           300 |
| `EFFECT_EXPIRED`      | Se retira la instancia señalada por `effectId` del objetivo y se registra su expiración.                                                                             |           200 |
| `COMBATANT_DEFEATED`  | Se señala la caída del destinatario, que sigue presente en la escena y la iniciativa.                                                                                |           400 |
| `TURN_ENDED`          | Se retira la marca del actor visual y se registra el fin del turno.                                                                                                  |             0 |
| `COMBAT_ENDED`        | `outcome` determina el texto del registro. La sincronización final habilita la vista del resultado.                                                                  |             0 |

### Qué se puede reconstruir

- **HP y recursos.** Cada hecho proporciona un valor posterior y una cantidad efectiva. Se asigna el saldo exacto. Si Dario parte de 5 HP y los eventos de curación y daño traen `remainingHp` de 10 y 7, la escena pasa de 5 a 10 y a 7. Desde la llegada del POST, el dato confirmado ya vale 7.
- **Apertura sin estado previo.** El 201 puede incorporar ataques enemigos. La respuesta carece de una copia de la escena anterior al primer evento. Se parte de los datos confirmados sin actor visual y se representan los valores posteriores explícitos. Un personaje puede aparecer herido desde el inicio. Restarle otra vez el daño produciría una cifra falsa.
- **Protección y duración.** El evento de aplicación informa del modificador y su duración inicial. Faltan la CA efectiva resultante y los pasos intermedios que reducen la duración. La tarjeta conserva la CA conocida hasta la copia final de `effectiveArmorClass` y `effects`. Una tirada sí trae la CA usada en ese ataque concreto. El cierre del combate puede limpiar efectos sin emitir expiraciones individuales.
- **Dados y nombres.** Los eventos de daño y curación declaran `rolls` y `modifier`. Faltan las caras de los dados, por lo que se muestran los valores obtenidos. La suma puede diferir de `amount`. Para habilidades se aprovechan los nombres del menú visto durante la partida. Los eventos enemigos solo aportan un identificador de habilidad. El presentador reconoce etiquetas como «Mordisco» y usa texto genérico ante claves desconocidas. Estas etiquetas nunca condicionan la selección.

### Ejemplo real de un ataque

En la [partida de ejemplo de la API](api.md#combates-de-entrenamiento), Aldren utilizó Proyectil ígneo contra Goblin 2. La intención salió con `expectedVersion: 0`. Este extracto de la respuesta 200 conserva los seis eventos y omite parte del estado y del menú por brevedad.

```json
{
  "version": 1,
  "status": "ACTIVE",
  "state": { "round": 1, "phase": "AWAITING_ACTION", "activeCombatantId": "p1" },
  "events": [
    { "type": "ABILITY_USED", "actorId": "p3", "abilityId": "fire-bolt", "targetIds": ["e2"] },
    {
      "type": "ATTACK_ROLLED",
      "actorId": "p3",
      "targetId": "e2",
      "abilityId": "fire-bolt",
      "roll": 12,
      "modifier": 5,
      "total": 17,
      "armorClass": 13,
      "hit": true,
      "critical": false
    },
    {
      "type": "DAMAGE_DEALT",
      "actorId": "p3",
      "targetId": "e2",
      "abilityId": "fire-bolt",
      "damageType": "FIRE",
      "rolls": [9],
      "modifier": 0,
      "halved": false,
      "amount": 7,
      "remainingHp": 0
    },
    { "type": "COMBATANT_DEFEATED", "targetId": "e2" },
    { "type": "TURN_ENDED", "actorId": "p3", "round": 1 },
    { "type": "TURN_STARTED", "actorId": "p1", "round": 1 }
  ]
}
```

1. Angular ya conserva la versión 1 con Dario activo. La escena todavía muestra la acción de Aldren. El nombre del hechizo procede del menú de la decisión anterior.
2. El detalle muestra `d20 (12) + 5 = 17 contra CA 13`. El mensaje de acierto procede de `hit`.
3. El dado de fuego dio 9. El daño efectivo fue 7. El indicador muestra `−7` y la barra pasa a 0 HP. La entrada siguiente marca la derrota del goblin.
4. Se cierra el turno de Aldren y se destaca a Dario. Tras sincronizar la escena se habilita el nuevo menú. La siguiente decisión enviará `expectedVersion: 1`.

## Tiempo, registro y cancelación

**×1** es la velocidad inicial. **×2** divide entre dos las esperas que se programen a continuación. Cambiar de velocidad mantiene el cursor de la secuencia. **Instantáneo** completa los pasos pendientes de inmediato y mantiene esa preferencia para las operaciones siguientes de la página. **Omitir** completa solo la reproducción actual.

```mermaid
flowchart TD
    Click["Omitir o pasar a Instantáneo"] --> Active{"¿Secuencia vigente?"}
    Active -->|No| Ignore["Sin cambios en la escena"]
    Active -->|Sí| Keep["Conservar referencia a la secuencia y su cursor"]
    Keep --> Sync["Invalidar generación, cancelar reloj y limpiar indicadores"]
    Sync --> Scene["Copiar escena confirmada"]
    Scene --> Log["Añadir al registro solo las entradas pendientes"]
    Log --> Done["Finalizar una vez"]
    Done --> Ready["ready o finished"]
```

`advance` conserva el número de generación con el que se programó la espera. Tanto el avance como la finalización comprueban que la secuencia sigue vigente. La cancelación incrementa la generación y elimina el temporizador. Incluso si una llamada diferida antigua llega a ejecutarse, ya no puede cambiar la escena ni la fase. Las animaciones CSS pueden terminar o desactivarse sin afectar al reloj.

El cursor apunta siempre al siguiente paso sin procesar. Al omitir se añaden sus entradas y las posteriores, sin volver a proyectar el daño ni programar esperas. Cada línea recibe un identificador estable. El registro conserva las entradas ya vistas, incluso tras una lectura de sincronización de esa partida. Si cambia la revisión durante una recuperación, se añade un aviso de que pueden faltar acontecimientos. Cambiar de combate reinicia el registro.

El `DestroyRef` de la página delimita la vida de ambos servicios. El reproductor cancela la secuencia y limpia la proyección al destruirse. El store vincula sus peticiones a `takeUntilDestroyed` y también a una señal de cambio de ruta. Salir cancela la espera del cliente, pero una escritura puede haberse confirmado en otra conexión. Al volver siempre se lee el estado del servidor.

## Conflictos y fallos de conexión

Dos pestañas del mismo servidor de desarrollo comparten la identidad provisional. Si ambas eligen sobre la misma revisión, la [escritura condicional](combat-persistence.md#concurrencia-optimista-y-atomicidad) solo permite confirmar una. La otra pestaña descarta su decisión y lee el mismo combate por ID. Consultar solo `/active` perdería el resultado si la primera pestaña hubiese terminado la partida.

```mermaid
sequenceDiagram
    participant A as Pestaña A
    participant S as Servidor
    participant B as Pestaña B
    A->>S: POST con versión 4
    S-->>A: 200 con versión 5
    B->>S: POST con versión 4
    S-->>B: 409 COMBAT_VERSION_CONFLICT
    B->>B: Entrar en syncing, limpiar selección y reproducción
    B->>S: GET del combatId original
    S-->>B: 200 con versión 5 y eventos vacíos
    B->>B: Sincronizar, avisar del cambio y mostrar turno o resultado
```

El [tratamiento de errores](../apps/web/src/app/features/combat/state/combat-errors.ts) utiliza el estado HTTP y el código público. Los mensajes del servidor y los detalles internos se quedan fuera de la vista.

| Situación                                                                      | Respuesta de la página                                                                                                                                                             |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 409 `COMBAT_VERSION_CONFLICT` o `COMBAT_ALREADY_FINISHED`                      | GET por ID y sincronización. La siguiente acción exige una nueva decisión.                                                                                                         |
| 409 `ACTIVE_COMBAT_EXISTS` o `ACTIVE_ADVENTURE_EXISTS`                         | Consultar el recurso activo y facilitar el acceso al intento entre encuentros.                                                                                                     |
| 422 `PARTY_NOT_READY`                                                          | Informar del problema y ofrecer volver al grupo.                                                                                                                                   |
| 422 por objetivo, habilidad, acciones o recursos                               | Volver a `ready` con la última revisión y sin selección. Conservar HP y recursos. Ofrecer elección alternativa o actualización mediante GET.                                       |
| 400                                                                            | Distinguir enlace inválido de petición incorrecta. Para una petición mal formada se puede volver a consultar el combate.                                                           |
| 403 y 404                                                                      | Informar del acceso de desarrollo deshabilitado, del usuario o grupo ausentes o del combate inaccesible. Un combate ajeno recibe el mismo mensaje que uno inexistente.             |
| 500                                                                            | Tratar un POST como incierto. Ante un fallo de lectura, indicar si falla el estado guardado, su versión, el contenido, el motor o el servidor. Mantener las decisiones bloqueadas. |
| 503, fallo de red, interrupción, respuesta ilegible o tiempo de espera agotado | Tras un POST, hacer una única lectura de recuperación. Si la lectura falla, ofrecer reintentar la conexión mediante GET.                                                           |

La recuperación de una acción usa su ID original. La de una creación sin ID usa `/active`. Si esta devuelve 204, el jugador decide si inicia una partida. Nunca se reenvía automáticamente un POST. Cuando falta la respuesta original, un GET puede restaurar el estado persistido, pero carece de las tiradas de esa operación.

## Lectura, teclado y pantallas pequeñas

`CombatHeader` muestra el encuentro, la ronda y la velocidad. `InitiativeBar` sigue `initiativeOrder` de principio a fin e identifica el turno mediante `aria-current`. `CombatantCard` mantiene a los caídos en su posición, indica el turno y distingue con texto los objetivos disponibles y elegidos. El emblema de cada clase se comparte con [Mi grupo](../apps/web/src/app/shared/class-presentation.ts). El escenario, los goblins y los iconos usan [SVG locales](../apps/web/public/combat/).

En escritorio el registro ocupa el 27 % del ancho y el espacio restante se destina al encuentro. Los enemigos se sitúan arriba y el grupo debajo. `CombatActionPanel` aparece bajo las tarjetas y `CombatResult` comunica el desenlace conservando la escena. `CombatLog` dispone de desplazamiento propio y permite consultar detalles anteriores sin perder la posición al recibir nuevas entradas.

En tableta y móvil, hasta 60 rem de ancho, el registro pasa debajo de la escena. El botón **Abrir** despliega la lista. Las entradas con una flecha permiten consultar el detalle de la tirada o del gasto de recursos. El mensaje de reproducción y **Omitir** quedan disponibles incluso con el registro cerrado. En las pantallas más pequeñas se compactan las tarjetas, la iniciativa y la cabecera. La vida se expresa con cifras y con una barra acotada entre 0 y 100 %.

El filete dorado identifica la habilidad seleccionada incluso cuando el foco azul pasa al objetivo. Los iconos representan la categoría y el alcance publicados en `ability`. Curación y Protección comparten el símbolo de conjuro sobre un aliado. La gema junto al icono indica un coste de recurso. En las tarjetas y el panel, `ResourceCounter` muestra el saldo visible y la capacidad. Hasta cinco unidades, cada rombo lleno representa una unidad disponible y cada rombo vacío una consumida.

Usa Tab para recorrer los botones y Enter o espacio para activarlos. El foco pasa de la habilidad a un objetivo elegible y después a la confirmación cuando procede. **Cancelar** y Escape permiten recuperar el foco en el panel. Al reproducir, la página facilita el acceso a **Omitir** y respeta el foco si estás leyendo el registro o cambiando la velocidad. Los anuncios de `aria-live` corresponden a la acción, al turno o al desenlace visibles. Con `prefers-reduced-motion: reduce` se eliminan las animaciones y transiciones CSS. Los textos y las cifras siguen disponibles, al igual que el modo **Instantáneo**.

## Estrategia de pruebas

Desde la raíz, `npm test -w @rpg/web` ejecuta Angular con Vitest y `npm run build:web` genera la aplicación optimizada. `npm test` incluye las verificaciones del motor y de la API. Las pruebas unitarias de la web utilizan [respuestas tipadas](../apps/web/src/app/features/combat/testing/combat.fixture.ts) y funcionan sin NestJS ni PostgreSQL. Las [pruebas de persistencia](combat-persistence.md#estrategia-de-pruebas) se ejecutan aparte con `npm run test:db`.

| Nivel               | Técnica y garantía                                                                                                                                                                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transporte          | `HttpTestingController` comprueba ruta, método, cuerpo exacto, 204, errores y ausencia de escrituras duplicadas.                                                                                                                                                                                |
| Store               | Se controla cuándo responde HTTP para comprobar el bloqueo inmediato, las selecciones, los conflictos y el descarte de respuestas de otra partida. Las habilidades ficticias permiten variar el coste y el alcance sin tocar el catálogo.                                                       |
| Presentación        | Las pruebas del presentador comprueban texto y datos matemáticos. Los temporizadores falsos de Vitest permiten avanzar paso a paso, cambiar de velocidad, omitir, destruir la página y comprobar que no queda trabajo diferido. Se restauran los temporizadores reales al terminar cada prueba. |
| Página y navegación | Se comprueban el contenido del DOM, las teclas, la interacción con las tarjetas, los parámetros de consulta, las peticiones de recuperación y el momento en que aparece el resultado.                                                                                                           |

Una prueba útil para detectar que las capas se han mezclado consiste en congelar el DTO final con 7 HP y avanzar el reloj desde los 5 HP iniciales hasta que se vean 10. En ese instante, verifica que el DTO sigue en 7. Al pulsar **Omitir**, la pantalla debe saltar directamente a 7 y el registro debe contener una sola entrada por hecho, incluso tras agotar los temporizadores.

Para verificar la integración, usa un entorno de desarrollo aislado. Abre la misma dirección en dos pestañas y actúa en ambas con la misma versión. Comprueba en la red del navegador el 409 y una sola lectura por ID. Prueba también F5 durante la animación y después del resultado. Para simular una desconexión manteniendo la interfaz, bloquea las peticiones a `/api/combats*` en el navegador. Retira el bloqueo y reintenta la lectura. Detener `npm run dev` apagaría también Angular.

## Límites y evolución

El entrenamiento actual tiene un encuentro y comparte el usuario de desarrollo entre clientes. El último estado se recupera desde PostgreSQL. Reconstruir un historial completo después de F5 requeriría persistir los acontecimientos. Los estados exactos anteriores a la apertura, las variaciones intermedias de CA y las duraciones paso a paso requerirían datos adicionales en el contrato.

Las categorías de objetivo admiten habilidades nuevas con los mismos tipos de coste y alcance. El catálogo actual carece de una habilidad `SELF`, por lo que su recorrido se prueba con datos tipados. Al terminar u omitir la reproducción se puede abrir el resultado de aventura, que muestra el [recibo confirmado](adventure-rewards.md) cuando existe. El registro de combate conserva exclusivamente los eventos del motor. El entrenamiento conserva los personajes y el oro del grupo.

## Progreso al volver al grupo

El resultado sigue mostrando solo el recibo del intento. Al volver a [Mi grupo](character-progression.md), una lectura nueva obtiene la XP, el nivel aplicado y las capacidades actuales. Los recursos en combate pertenecen al snapshot histórico. Si los datos cambian mientras se inicia el entrenamiento o la aventura, `409 ADVENTURE_STATE_CONFLICT` provoca una consulta del estado vigente. El jugador decide si vuelve a empezar.
