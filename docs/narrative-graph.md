# C2 · Grafo narrativo, decisiones persistentes y consecuencias

**Rama** `feat/narrative-graph` · **Documento** `docs/narrative-graph.md` · **Estado** Diseño definitivo para implementación. Las doce decisiones están cerradas en la opción A. Los resultados de aceptación de C2 quedan por ejecutar.

[Alcance](#1-objetivo-y-límites) · [Ediciones](#2-ediciones-e-inicialización) · [Motor](#3-contrato-del-dominio-narrativo) · [Guion y rutas](#4-contenido-cerrado-de-la-última-campanada-110) · [Persistencia](#5-persistencia-e-invariantes) · [REST y concurrencia](#6-contratos-rest) · [Angular](#7-angular-en-campaignscampaignrunid) · [Migración](#8-integridad-migración-y-despliegue) · [Pruebas](#9-plan-de-pruebas) · [Cierre](#10-criterios-de-aceptación-y-cierre)

> **Resumen de implementación.** Una quinta migración añade dos columnas opcionales y una tabla. La API incorpora un POST de decisiones y amplía el detalle. El navegador usa la ruta de partida existente. La única entrada en el historial por transición sirve también de recibo de idempotencia. El punto de continuidad de C3 es `refuge-secured`.

## 1. Objetivo y límites

Una partida nueva de _La última campanada_ comienza ante la crecida. Dos elecciones cambian a quién se encuentra en el refugio, qué se averigua y quién recibe ayuda. El servidor conserva esas consecuencias aunque el jugador recargue, cambie de pestaña o pierda la respuesta de una elección. La última pantalla permite leer el resultado y la crónica. La partida sigue activa.

**Unidad de persistencia.** Cada elección aceptada, incluido un avance explícito «Continuar», cambia exactamente una revisión y genera un recibo duradero. El estado actual permite jugar sin reconstruir el pasado. El historial permite explicar lo ocurrido y resolver reintentos sin aplicar dos veces los efectos.

### 1.1. Punto de partida confirmado de C1

| Referencia                           | Valor al cerrar C1                                                                                                             |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Git                                  | `main` y `origin/main` en `07eee3e652b58478886887b9278a0a9336e7ca27`                                                           |
| Pruebas                              | 1.471/1.471, de ellas 308 de motor, 442 de API, 469 de Angular y 252 de PostgreSQL                                             |
| PostgreSQL                           | 17.12, cuatro migraciones aplicadas, siete tablas de dominio, sin deriva                                                       |
| Datos                                | 21 filas. Un usuario, un grupo clásico, tres fichas, ocho intentos, ocho combates, cero recompensas y cero partidas de campaña |
| Actividad clásica                    | Siete victorias y un entrenamiento activo en revisión 0 al cerrar C1                                                           |
| Huella completa C1, siete tablas     | `f6c60cc465613f245e52d5a5b366b8ea4848ab1f9e709265c867acae763fd50a`                                                             |
| Proyección histórica 7C, seis tablas | `6dfa8f1e1580c927105ea89cb4ef34ff88af9dc36f31b9f84907c2e3bc69121f`                                                             |

La referencia describe el cierre de C1. Antes de desplegar se obtiene un manifiesto nuevo y se explica cualquier diferencia. El contrato de creación, las fichas y la protección del ámbito clásico proceden de [C1 · Partidas de campaña](campaign-runs.md). El resto de este documento especifica el comportamiento exigido a C2.

### 1.2. Entregas y responsabilidades

| Fase                       | Responsabilidad                                                                                                                        | Condición de salida                                                                                                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C2.1 · Motor y contenido   | Dominio puro en `@rpg/engine`. Definición, catálogo histórico y validación de `last-bell@1.1.0` en `ContentModule`.                    | Se recorren las cuatro historias con las tres clases. El catálogo inválido impide el arranque. La edición nueva permanece sin publicar hasta que exista persistencia compatible. |
| C2.2 · Persistencia y HTTP | Quinta migración, proyecciones de integridad, creación con nodo inicial, detalle, decisiones, concurrencia y recibos en NestJS/Prisma. | Se publica la edición nueva con la API compatible. Migración, aislamiento, rollback, conflictos y reintentos demostrados en bases temporales.                                    |
| C2.3 · Angular y cierre    | Vista narrativa en la ruta actual, recuperación, pruebas de navegador, documentación y ensayo de despliegue.                           | Se puede jugar y recuperar el piloto. La aplicación clásica y la edición histórica siguen legibles. El despliegue real tiene una autorización independiente.                     |

El motor conoce clases, condiciones y transiciones puras. `ContentModule` resuelve la edición fijada y conserva los textos. `CampaignsModule` resuelve usuario, propiedad, transacción, bloqueo, respuesta pública y errores. Angular presenta la proyección autorizada. El cliente nunca recibe el catálogo completo del grafo.

### 1.3. Ámbitos y exclusiones

- **Cuenta** (`user_id`). Propiedad e identidad provisional mediante `DEV_USERNAME`. La unicidad de la clave de decisión se delimita por cuenta. La clave de creación de C1 pertenece a otra operación.
- **Partida** (`campaign_run_id`). Nodo, variables, historial y protagonista propios. Dos partidas de un usuario pueden seguir rutas distintas con el mismo nombre y clase.
- **Combate** (`combat_id`). Conserva sus snapshots y reglas. C2 no crea combates, intentos ni recompensas.
- **Clásico**. `parties.campaign_run_id IS NULL` sigue siendo el predicado de ámbito junto con el propietario. Se conservan `/party`, `/adventures`, `/combat`, sus rutas API, la semilla y el alcance clásico de `progression:check` y `progression:reconcile`. Se prueba su regresión sin rediseñarlos.

Se aplazan _El libro de nombres_, XP y encuentros de campaña a la evolución posterior. C3 determinará la concesión de XP por objetivos con las garantías de 7B–7C y el puente de edición. H8 incorporará autenticación. C4 aborda reclutamiento, C5 formación, C6 mortalidad y sucesión, C7 economía e inventario. C2 carece de finales jugables, oro, niveles nuevos, efectos de combate, decisiones aleatorias y rediseño global.

**Visión posterior a C3.** El Tutorial será otra campaña del catálogo. Su obligatoriedad y la posibilidad de saltarlo se decidirán entonces. El Sandbox será independiente del grupo clásico y de las partidas. Un Códice de cuenta acumulará derrotas confirmadas por plantilla estable de criatura, conservando la edición de contenido que identifica cada variante. Cada criatura tendrá su propio umbral. El futuro cómputo necesitará distinguir dos ejemplares iguales vencidos en un combate de dos entregas del mismo resultado. Una identidad de ocurrencia por combate y ejemplar permitiría deduplicar esa entrega. C2 reserva únicamente la separación conceptual. No introduce tablas, contadores, DTO ni endpoints para esas funciones.

## 2. Ediciones e inicialización

**Corte de entrega.** La tabla siguiente y los contratos narrativos del apartado 6 describen el sistema a partir de C2.2. En C2.1, `last-bell@1.0.0` sigue siendo la única edición vigente para listado y creación. La edición `1.1.0` se resuelve internamente por clave exacta y se valida al cargar el catálogo, incluso sin estar publicada. Su presencia en memoria no cambia la selección de la edición vigente ni los DTO de C1.

| Edición           | Catálogo de creación                  | Nueva intención                                                      | Lectura de una partida existente                                       | Decisiones                                     |
| ----------------- | ------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------- |
| `last-bell@1.0.0` | Histórica, resoluble por clave exacta | `409 CAMPAIGN_CONTENT_CHANGED`                                       | Detalle C1 con `narrative = null` y aviso histórico                    | `409 NARRATIVE_NOT_AVAILABLE`                  |
| `last-bell@1.1.0` | Vigente                               | `201` con nodo `flood`, estado inicial, revisión 0 e historial vacío | Escena o refugio, variables proyectadas solo mediante texto y opciones | Admitidas en `SCENE` activa y revisión vigente |

Una **creación ya confirmada** conserva su `200` y su `Location`, incluida una de `1.0.0`. La resolución de su clave precede al contraste con la edición vigente. Una intención nueva contra la edición retirada tiene el tratamiento de la tabla.

La definición histórica de C1 sigue siendo válida sin grafo. En el catálogo, la presencia de un grafo validado identifica una edición narrativa. Solo estas ediciones se someten al validador del apartado 3. Una edición publicada como narrativa que pierda el grafo falla al cargar el catálogo.

El catálogo indexa por el par `(campaignId, contentVersion)` y selecciona exactamente una edición vigente por campaña publicada. Los IDs de nodo y opción se interpretan dentro de ese par. Cada edición publicada queda congelada, incluidos textos de crónica, condiciones y destinos. Los cambios de contenido requieren otra edición. Una definición histórica ausente para una partida propia produce inconsistencia controlada. Queda prohibido sustituirla por la última.

Se conservan `rulesetVersion = xp-v1`, `progressionMode = XP`, las plantillas `fighter`, `cleric`, `wizard`, nivel inicial 1, 0 XP, umbral 300, tope 2 y una sucesión prevista. El protagonista nace con ordinal 1 y `party_slot = 0`. Crear la partida, generar el nodo y estado iniciales, insertar grupo y ficha y releer el agregado forman una transacción. Ningún efecto de entrada se ejecuta al abrir o refrescar la pantalla.

**Edición histórica.** C2 conserva íntegramente las partidas `1.0.0`, aunque el cierre real de C1 tuviese cero. No hay conversión automática, reinicio de versión ni migración al leer. **Continuidad futura.** C3 deberá definir expresamente el puente desde `(last-bell, 1.1.0, refuge-secured)` hacia `1.2.0`, su comprobación de revisión y la transformación de variables. Una nueva publicación por sí sola nunca avanza una partida.

## 3. Contrato del dominio narrativo

### 3.1. Tipos y límites

Todos los objetos son estrictos, serializables como JSON y validados con Zod. Las listas mantienen el orden de autoría. Cada campo listado es obligatorio salvo indicación expresa. Los límites de texto se miden en puntos de código Unicode. El catálogo usa texto plano y rechaza etiquetas ejecutables, controles, cadenas vacías o compuestas solo de espacios e interpolaciones dinámicas. Los IDs son sensibles a mayúsculas y se validan sin correcciones silenciosas.

| Tipo                   | Contrato exacto                                                                                                                                                                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ID editorial           | Nodo, opción, campaña, clave de variable y etiqueta editorial usan 1–64 caracteres ASCII con patrón `^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`. Se excluyen claves de prototipo como `constructor` y `prototype`.                                                               |
| Grafo                  | `initialNodeId`, `variables` (0–16 definiciones), `nodes` (2–64). La definición de campaña aporta las clases permitidas, sin duplicados.                                                                                                                               |
| Variable               | `id`, `type`, `initial`. `boolean` acepta exactamente verdadero o falso JSON. `enum` exige además `values`, de 2 a 12 símbolos distintos con patrón `^[A-Z][A-Z0-9_]{0,31}$`. El valor inicial pertenece al dominio.                                                   |
| Estado                 | `schemaVersion` numérico literal 1 y `variables`, objeto con exactamente las claves declaradas y los valores tipados. El nodo se almacena aparte. El contexto aporta `classId` del protagonista vigente. Solo la proyección de lectura del apartado 3.2 admite `null`. |
| Condición              | Lista `when` de 0–8 predicados en conjunción. La lista vacía se cumple siempre. Predicado `VARIABLE_IS` con `variableId` y `value` tipado, o `CLASS_IS` con `classId` permitido. El discriminante es `kind`.                                                           |
| Efecto                 | Asignación literal `SET` con `kind`, `variableId` y `value` tipado. Lista `effects` de 0–8, como máximo una asignación por variable. Las asignaciones se aplican sobre una copia tras validar la opción.                                                               |
| Fragmento              | `text` (1–800) y `when`. Se muestran los fragmentos cumplidos, sin huecos y en orden. Cada fragmento visible constituye un párrafo.                                                                                                                                    |
| Nodo                   | `nodeId`, `kind`, `title` (1–96), `fragments` (1–8), `choices` y `tags` (0–4 IDs distintos). `SCENE` tiene 1–6 opciones. `CHECKPOINT` tiene la lista vacía.                                                                                                            |
| Opción                 | `choiceId`, `label` (1–120), `targetNodeId`, `when`, `unavailable`, `effects`, `recap` (1–240), `showInRecap` booleano y `tags` (0–4 IDs distintos).                                                                                                                   |
| Disponibilidad fallida | `unavailable` contiene `mode = HIDE` sin motivo o `mode = BLOCK` y `reason` público (1–160). El motivo solo se proyecta si falla la condición.                                                                                                                         |

`tags` y `showInRecap` son metadatos editoriales. Pueden cambiar la presentación o agrupar acciones en el futuro. La elegibilidad, el destino, el incremento de revisión y los efectos nunca dependen de ellos. El esquema rechaza `BRANCH`, contadores, scripts, expresiones evaluables, callbacks, nodos automáticos, efectos al entrar y campos reservados para otros hitos.

### 3.2. Operaciones puras de `@rpg/engine`

Los nombres siguientes fijan las responsabilidades de la interfaz de dominio. No describen clases de NestJS.

| Operación                | Entrada                                                                                               | Salida y garantías                                                                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validateNarrativeGraph` | Definición desconocida y clases de la edición                                                         | Grafo validado e inmutable o diagnósticos con edición, ruta del campo y estado testigo cuando proceda.                                                                                      |
| `createNarrativeState`   | Grafo validado                                                                                        | Par nuevo `currentNodeId`, `narrativeState` con los valores iniciales. Sin reloj, IDs aleatorios ni historial.                                                                              |
| `projectNarrative`       | Grafo, par actual y `classId` permitido o `null` para lectura sin protagonista en un estado no activo | Tipo, título, párrafos y opciones públicas en orden de autoría. Con `null` se aplica la regla de proyección pasiva siguiente.                                                               |
| `applyNarrativeChoice`   | Grafo, par actual, `classId` permitido obligatorio y `choiceId`                                       | Nuevo par y transición `fromNodeId`, `choiceId`, `toNodeId`. Comprueba de nuevo que la opción pertenece a la escena y está habilitada, aplica las asignaciones una vez y valida el destino. |

**Proyección sin clase.** El adaptador de la API autoriza `classId = null` únicamente si falta el protagonista en `SUCCESSION_PENDING` o `ENDED`. En el motor, `projectNarrative` valida el par `(nodeId, variables)` contra la unión de ternas alcanzables de las clases permitidas. Debe existir al menos una clase que alcance **el par completo**. Omite todo fragmento cuyo `when` incluya `CLASS_IS`, evalúa los demás con las variables presentes y devuelve `choices = []` incluso en una escena con opciones incondicionales. No se asigna una clase por defecto ni se combinan párrafos de distintas clases. Con clase válida se exige la terna de esa clase. Una clase desconocida nunca se convierte en `null`. La proyección pasiva no crea una clase adicional en el análisis estático. `applyNarrativeChoice` rechaza la ausencia de clase.

La proyección y la aplicación comparten el evaluador. Un intento sobre una elección desconocida o inaccesible produce un rechazo de dominio uniforme. Un estado inválido produce un error de integridad distinto. El motor desconoce usuarios, revisiones SQL, cabeceras, HTTP, Prisma y Angular. La API construye la crónica recorriendo los recibos ordenados y resolviendo cada texto en su edición de origen.

### 3.3. Validación estática al cargar el catálogo

1. Validar Zod estricto, cardinalidades, unicidad de edición, clases, variables, valores, nodos y `choiceId` **en todo el grafo**. Verificar que la raíz existe y es `SCENE`, que hay al menos un `CHECKPOINT` y que cada destino existe.
2. Resolver cada predicado y asignación contra su dominio. Rechazar predicados duplicados o contradictorios sobre la misma clave o clase, escrituras duplicadas, motivos ausentes y textos de crónica con plantillas. Revisar editorialmente que cada `recap` se entiende aislado y no atribuye la decisión al protagonista vigente.
3. Recorrer todas las aristas con detección de ciclos, incluidas las condicionadas, las aparentemente imposibles y los componentes aislados. Rechazar autoaristas y ciclos. La reconvergencia es válida.
4. Partir del estado inicial de **cada clase admitida**. Explorar únicamente transiciones habilitadas. La clave de visita es la terna `(nodeId, variables canónicas, classId)` con claves de variable ordenadas. Dos historias que llegan a un nodo con variables distintas se validan por separado.
5. En **cada terna alcanzable** exigir al menos un párrafo visible. Toda `SCENE` exige al menos una opción habilitada. Una opción bloqueada con motivo cuenta como cero salidas. En `CHECKPOINT` exigir cero opciones. Dado el DAG finito, estas condiciones garantizan que todo camino termina en un punto de cierre.
6. La **unión** de los nodos alcanzados por todas las clases debe cubrir el grafo. Cada opción debe quedar habilitada en al menos una terna y cada fragmento debe aparecer al menos una vez en la unión. Una escena exclusiva de Mago es válida si las otras clases conservan una salida legal en sus rutas.
7. Límite de validación de 10.000 ternas por edición. Al superarlo se rechaza la edición con diagnóstico, sin aceptar un análisis incompleto. Se guarda en memoria el conjunto validado de ternas para comprobar estados activos al leer. El límite de 64 nodos acota cada camino a 63 transiciones. Las pruebas de recorridos conservan las rutas distintas incluso cuando la validación reutiliza una terna.

Una definición inválida impide publicar el catálogo. Un fallo de integridad encontrado posteriormente en una partida propia se informa como `500`. No se reconstruyen ni sobrescriben estados desde un GET.

## 4. Contenido cerrado de _La última campanada_ 1.1.0

**Tramo** «La crecida». Nueve nodos, once aristas, dos elecciones con consecuencias, una reconvergencia jugable en `refuge` y un único cierre común `refuge-secured`. El refugio cierra este tramo y conserva la historia para C3. La campana de alarma de la esclusa es distinta de la campana de la torre vacía.

```mermaid
flowchart TD
    F["La crecida · v0"] --> S["La esclusa · v1"]
    S -->|Rescate| C["A contracorriente · v2"]
    S -->|Alarma| L["El barrio bajo · v2"]
    C --> R["El refugio · v3"]
    L --> R
    R -->|Rescate| T["El testimonio · v4"]
    R -->|Ambas rutas| I["La enfermería · v4"]
    R -->|Alarma| W["Los vigías · v4"]
    T --> P["Refugio asegurado · v5"]
    I --> P
    W --> P
```

### 4.1. Variables persistentes

| ID              | Tipo y dominio                            | Inicial     | Significado                                                                            |
| --------------- | ----------------------------------------- | ----------- | -------------------------------------------------------------------------------------- |
| `sluice-choice` | `enum` con `UNDECIDED`, `RESCUE`, `ALARM` | `UNDECIDED` | Qué se hizo en la esclusa. Se fija una sola vez al salir de ella.                      |
| `heard-report`  | `boolean`                                 | `false`     | Se escuchó un testimonio en el refugio. El informante depende de la decisión anterior. |

En `refuge`, el valor falso significa que la segunda decisión está pendiente. A partir de `infirmary` y en el cierre de esa ruta significa que se dedicó ese tiempo a los heridos. El nodo distingue ambos casos sin introducir una tercera variable. En las tablas se abrevia `sluice-choice = RESCUE` como **R**, `sluice-choice = ALARM` como **A** y `heard-report` como **H**. Estas abreviaturas solo sirven para leer el documento.

### 4.2. Nodos y fragmentos en orden de presentación

Cada fila de la primera tabla es el fragmento incondicional inicial de un nodo. Los ocho primeros son `SCENE`. El último es `CHECKPOINT`. La columna de etiqueta indica la lista editorial de un único elemento.

| Nodo             | Título            | Etiqueta     | Párrafo inicial                                                                                                                                                                                                 |
| ---------------- | ----------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flood`          | La crecida        | `arrival`    | El río se ha tragado el primer peldaño del puente. Desde la torre vacía llega una campanada. En la orilla, una niña se vuelve al oír su nombre.                                                                 |
| `sluice`         | La esclusa        | `dilemma`    | La barquera cuelga de un cabo bajo la compuerta. A tres pasos está la cuerda de alarma del barrio bajo. El agua arrancará la pasarela en cuanto ceda el último clavo. Solo hay tiempo para tirar de una cuerda. |
| `current`        | A contracorriente | `aftermath`  | La barquera cae de rodillas sobre los tablones. Cuando consigue respirar, pregunta si alguien ha avisado al barrio. La campana de la esclusa sigue quieta.                                                      |
| `low-quarter`    | El barrio bajo    | `aftermath`  | La alarma despierta las casas junto al río. Los vigías guían a las familias escaleras arriba. Al volver la vista hacia la pasarela, el cabo de la barquera ya no está.                                          |
| `refuge`         | El refugio        | `dilemma`    | En la capilla han tendido mantas sobre los bancos. Antes de cerrar las puertas queda tiempo para escuchar un relato o ayudar en la enfermería.                                                                  |
| `testimony`      | El testimonio     | `aftermath`  | La barquera dibuja con agua una curva bajo la torre. «Es el viejo canal de desagüe. A esta hora aún se puede pasar».                                                                                            |
| `lookouts`       | Los vigías        | `aftermath`  | Uno de los vigías extiende un plano sobre el altar. Dos luces recorren el acceso a la torre y se cruzan en el portillo norte a cada campanada.                                                                  |
| `infirmary`      | La enfermería     | `aftermath`  | Una mano sostiene la lámpara mientras otra aprieta el vendaje. Cuando la última camilla queda libre, ya han guardado los mapas.                                                                                 |
| `refuge-secured` | Refugio asegurado | `checkpoint` | La tranca encaja. Afuera vuelve a sonar la torre. Esta vez, desde el fondo de la capilla, alguien contesta en voz baja.                                                                                         |

Los fragmentos siguientes se añaden después del párrafo inicial, en el orden de la tabla. Toda condición de clase se refiere al protagonista vigente y se evalúa en el servidor.

| Nodo             | Condición       | Párrafo adicional                                                                                                             |
| ---------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `flood`          | Clase `fighter` | El puente aguanta por los travesaños. Hay que pisar donde asoman los clavos.                                                  |
| `flood`          | Clase `cleric`  | El toque se parece al de difuntos, salvo por el silencio donde debería sonar la segunda nota.                                 |
| `flood`          | Clase `wizard`  | El eco llega un instante antes que el tañido. Ninguna corriente de aire explica eso.                                          |
| `refuge`         | R               | La barquera espera junto al fuego. Los vigías siguen buscando vecinos en el barrio.                                           |
| `refuge`         | A               | Los vigías han llegado con el primer grupo de familias. Entre los recién llegados nadie reconoce a la barquera.               |
| `refuge-secured` | R y H verdadero | La barquera está a salvo. Ha quedado señalado un paso bajo la torre, pero aún faltan familias del barrio.                     |
| `refuge-secured` | R y H falso     | La barquera está a salvo y la enfermería puede recibir a más vecinos. Sigue sin conocerse un paso hacia la torre.             |
| `refuge-secured` | A y H verdadero | Las familias avisadas duermen bajo techo. Se conoce la ronda del portillo norte. De la barquera no hay noticias.              |
| `refuge-secured` | A y H falso     | Los heridos del barrio han recibido ayuda. Nadie ha estudiado la ronda de la torre y sigue sin haber noticias de la barquera. |

### 4.3. Opciones y efectos

La tabla fija el orden dentro de cada escena. «Siempre» equivale a `when` vacío. «Sin cambio» significa lista de efectos vacía, no una reescritura de variables. Las opciones incondicionales usan `HIDE` como política inalcanzable. Las opciones con crónica visible llevan la etiqueta `decision` y las demás `continue`. Estas etiquetas carecen de efectos lógicos.

| Origen        | `choiceId`               | Rótulo                             | Condición | Destino          | Asignación               |
| ------------- | ------------------------ | ---------------------------------- | --------- | ---------------- | ------------------------ |
| `flood`       | `approach-sluice`        | Acercarse a la esclusa             | Siempre   | `sluice`         | Sin cambio               |
| `sluice`      | `rescue-ferrywoman`      | Tirar del cabo de la barquera      | Siempre   | `current`        | `sluice-choice = RESCUE` |
| `sluice`      | `sound-alarm`            | Tocar la alarma del barrio         | Siempre   | `low-quarter`    | `sluice-choice = ALARM`  |
| `current`     | `escort-ferrywoman`      | Acompañar a la barquera al refugio | Siempre   | `refuge`         | Sin cambio               |
| `low-quarter` | `follow-neighbours`      | Seguir a las familias al refugio   | Siempre   | `refuge`         | Sin cambio               |
| `refuge`      | `hear-ferrywoman`        | Escuchar a la barquera             | R         | `testimony`      | `heard-report = true`    |
| `refuge`      | `hear-lookouts`          | Escuchar a los vigías              | A         | `lookouts`       | `heard-report = true`    |
| `refuge`      | `aid-wounded`            | Atender a los heridos              | Siempre   | `infirmary`      | Sin cambio               |
| `testimony`   | `secure-after-testimony` | Asegurar la puerta                 | Siempre   | `refuge-secured` | Sin cambio               |
| `lookouts`    | `secure-after-watch`     | Asegurar la puerta                 | Siempre   | `refuge-secured` | Sin cambio               |
| `infirmary`   | `secure-after-aid`       | Asegurar la puerta                 | Siempre   | `refuge-secured` | Sin cambio               |

- `hear-ferrywoman` usa `HIDE` si falta la barquera. El DTO omite la opción entera.
- `hear-lookouts` usa `BLOCK` si los vigías no han vuelto. El valor literal de `blockedReason` es `Los vigías siguen buscando vecinos en el barrio` **sin punto final**. El párrafo narrativo de 4.2 conserva su propia puntuación. En la ruta de rescate hay tres opciones visibles y dos habilitadas. En la ruta de alarma hay dos visibles y ambas habilitadas.
- En `refuge-secured` la lista de opciones es vacía. La pantalla indica «Fin del tramo disponible. Tu partida seguirá guardada en el refugio». No ofrece reinicio de la misma partida ni simula un final.

### 4.4. Crónica y auditoría

Cada `choiceId` tiene un texto autónomo. Se prohíbe interpolar nombre o clase, consultar la ficha vigente para redactar el pasado o atribuir hechos a un futuro sucesor. C2 no añade `protagonist_character_id`. La combinación de edición, nodo de origen y opción permite recuperar el texto original aunque el grupo cambie.

| `choiceId`               | `showInRecap` | `recap`                                                                               |
| ------------------------ | ------------- | ------------------------------------------------------------------------------------- |
| `approach-sluice`        | false         | La crecida obligó a acercarse a la esclusa.                                           |
| `rescue-ferrywoman`      | true          | La barquera fue rescatada de la esclusa. El barrio quedó sin aviso.                   |
| `sound-alarm`            | true          | La alarma de la esclusa permitió evacuar el barrio. Se perdió de vista a la barquera. |
| `escort-ferrywoman`      | false         | La barquera llegó al refugio de la capilla.                                           |
| `follow-neighbours`      | false         | Las familias del barrio alcanzaron la capilla.                                        |
| `hear-ferrywoman`        | true          | La barquera reveló un paso bajo la torre por el canal de desagüe.                     |
| `hear-lookouts`          | true          | Los vigías explicaron la ronda del portillo norte de la torre.                        |
| `aid-wounded`            | true          | Se atendió a los heridos del refugio mientras se guardaban los mapas.                 |
| `secure-after-testimony` | false         | La puerta del refugio quedó asegurada tras el relato de la barquera.                  |
| `secure-after-watch`     | false         | La puerta del refugio quedó asegurada tras el informe de los vigías.                  |
| `secure-after-aid`       | false         | La puerta del refugio quedó asegurada al terminar las curas.                          |

### 4.5. Oráculo del piloto

| Historia | Elección en v1 | Elección en v3 | Escena en v4 | Variables finales | Consecuencia comprobable             |
| -------- | -------------- | -------------- | ------------ | ----------------- | ------------------------------------ |
| R1       | Rescate        | Barquera       | `testimony`  | RESCUE, true      | Paso bajo la torre                   |
| R2       | Rescate        | Heridos        | `infirmary`  | RESCUE, false     | Capacidad para recibir a más vecinos |
| A1       | Alarma         | Vigías         | `lookouts`   | ALARM, true       | Ronda del portillo conocida          |
| A2       | Alarma         | Heridos        | `infirmary`  | ALARM, false      | Heridos del barrio atendidos         |

Las cuatro rutas llegan a `refuge-secured` con revisión 5, cinco recibos, dos entradas de crónica (revisiones 2 y 4), `status = ACTIVE`, `outcome = NULL` y `ended_at = NULL`. La consecuencia es observable en el propio tramo. C2 no promete bonificaciones mecánicas futuras. Los doce recorridos de prueba son las cuatro rutas por las tres clases. La exploración estática debe encontrar 14 ternas por clase y 42 en total.

## 5. Persistencia e invariantes

### 5.1. Quinta migración

Una migración aditiva denominada `add_narrative_graph` amplía `campaign_runs` y crea `campaign_decisions`. El resultado previsto es de cinco migraciones y ocho tablas de dominio. El catálogo permanece versionado en código. Se revisan manualmente el SQL generado, las restricciones y la función y el trigger de inmutabilidad. Las cuatro migraciones históricas, sus bytes y sus checksums se conservan.

| Elemento en `campaign_runs`     | PostgreSQL / Prisma             | Invariante                                                                             |
| ------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------- |
| `current_node_id`               | TEXT nullable / String opcional | ID de nodo del grafo fijado. Sin valor por defecto.                                    |
| `narrative_state`               | JSONB nullable / Json opcional  | Estado de esquema 1. Sin valor por defecto ni copia del nodo.                          |
| `version`                       | INTEGER existente / Int         | Revisión global de la partida. Se comparte con los futuros comandos de C3 en adelante. |
| `status`, `outcome`, `ended_at` | Columnas C1 intactas            | El checkpoint únicamente cambia nodo, estado, versión y fecha de actualización.        |
| `updated_at`                    | TIMESTAMPTZ(3) existente        | En una decisión coincide exactamente con la fecha del recibo.                          |

Se conserva el índice único de C1 sobre `(id, user_id)` que sirve de destino de la FK. Se añade la colección de decisiones al modelo Prisma de partida, sin introducir una segunda relación independiente que pierda la pertenencia.

**Restricción física del par.** Solo se aceptan dos ramas. Cada conjunción debe resultar explícitamente verdadera, mediante `IS TRUE` o conversión equivalente de desconocido a falso.

1. Rama histórica. Ambas columnas son SQL `NULL` de forma explícita. Prisma usa el significado de `DbNull`. Un valor JSON `null` no equivale a ausencia SQL.
2. Rama narrativa. Ambas columnas son SQL `NOT NULL`. El nodo cumple el formato de ID y la longitud. El JSON es objeto, contiene las claves `schemaVersion` y `variables`, y el tipo de `variables` es objeto. Se exigen simultáneamente `jsonb_typeof(narrative_state->'schemaVersion') = 'number'`, `narrative_state->'schemaVersion' = '1'::jsonb` y `narrative_state->>'schemaVersion' = '1'`. El primer predicado excluye la cadena `"1"`. El segundo comprueba el valor numérico. El tercero excluye representaciones persistidas con escala, como `1.0` y `1.00`, que por igualdad numérica pasarían. La comprobación se aplica a la [representación conservada por JSONB](https://www.postgresql.org/docs/17/datatype-json.html), no a la ortografía original de la petición. Una notación que ya se normalizó a `1` antes de la comprobación es indistinguible del entero.

La comprobación explícita de existencia y verdad evita que una clave ausente pase como `UNKNOWN`. Véanse [restricciones de PostgreSQL 17](https://www.postgresql.org/docs/17/ddl-constraints.html) y [operadores JSON](https://www.postgresql.org/docs/17/functions-json.html). La BD valida la forma mínima sin incrustar versiones del catálogo en el DDL. El servicio exige el par vacío para `1.0.0` y el par completo para `1.1.0`. Zod estricto en lectura y escritura verifica campos exactos, dominios, referencias y coherencia de la terna con la edición.

### 5.2. `campaign_decisions` como historial y recibo

Todas las columnas son obligatorias. La escritura pertenece a la misma transacción que el avance. Se persiste la información necesaria para devolver el recibo original sin consultar la escena posterior.

| Columna                                   | Tipo PostgreSQL / Prisma  | Regla                                                                                                                                                                              |
| ----------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                      | UUID / String UUID        | PK generada una vez. Identifica el recibo como `decisionId`.                                                                                                                       |
| `campaign_run_id`                         | UUID / String UUID        | Partida a la que se aplicó la transición.                                                                                                                                          |
| `user_id`                                 | UUID / String UUID        | Propietario resuelto por el servidor, reforzado por la FK compuesta.                                                                                                               |
| `content_version`                         | TEXT / String             | Edición que interpretó la opción. Texto no vacío tras recortar espacio, tabulador y saltos de línea. El identificador de campaña procede de la partida, que conserva su identidad. |
| `from_node_id`, `choice_id`, `to_node_id` | TEXT / String             | IDs de 1–64 con el patrón del dominio. Origen y destino distintos en el DAG.                                                                                                       |
| `version_before`                          | INTEGER / Int             | De 0 a 2.147.483.646.                                                                                                                                                              |
| `version_after`                           | INTEGER / Int             | De 1 a 2.147.483.647. Debe ser exactamente la anterior más uno.                                                                                                                    |
| `request_key`                             | UUID / String UUID        | Cabecera normalizada. Nunca sale en el DTO.                                                                                                                                        |
| `request_fingerprint`                     | TEXT / String             | Exactamente 64 hexadecimales minúsculos.                                                                                                                                           |
| `created_at`                              | TIMESTAMPTZ(3) / DateTime | Instante lógico de la escritura, obligatorio y suministrado por el servicio.                                                                                                       |

**Restricciones e índices físicos previstos**

| Nombre físico                                     | Alcance                                                                                                                                                                                                                                             |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_decisions_pkey`                         | PK sobre `id`.                                                                                                                                                                                                                                      |
| `campaign_decisions_campaign_run_id_user_id_fkey` | FK `(campaign_run_id, user_id) → campaign_runs(id, user_id)`, ambas columnas obligatorias, `MATCH SIMPLE`, `ON DELETE RESTRICT` y `ON UPDATE RESTRICT`. Una fila de A con el usuario propietario de B se rechaza si los propietarios son distintos. |
| `campaign_decisions_user_request_key_key`         | Único inmediato sobre `(user_id, request_key)`. Única colisión recuperable por la ruta de idempotencia de decisiones. El mapeo Prisma fija este nombre literalmente.                                                                                |
| `campaign_decisions_run_version_after_key`        | Único inmediato sobre `(campaign_run_id, version_after)`. Sirve para crónica ordenada y evita dos recibos en la misma revisión.                                                                                                                     |
| `campaign_decisions_append_only`                  | Trigger por fila `BEFORE UPDATE OR DELETE` que rechaza ambas operaciones, incluidos cambios sin efecto.                                                                                                                                             |

Los `CHECK` físicos cubren formato de IDs, huella, contenido no vacío, origen y destino, cotas y sucesión de revisiones. Para la igualdad aritmética se amplían los operandos a `BIGINT` **antes** de sumar. La validez del cálculo no depende del orden de evaluación de otros `CHECK`. Consúltese la referencia de [tipos numéricos de PostgreSQL 17](https://www.postgresql.org/docs/17/datatype-numeric.html).

La versión del recibo es histórica. Vincularla con una FK a la edición actual de la partida impediría el puente futuro. Tampoco se replica el estado entero por paso ni se guarda un texto mutable de interfaz. El índice por partida y revisión cubre el acceso principal al historial. No se añade otro por partida sin una necesidad medida.

**Mapeo Prisma.** Fijar `map:` explícitamente en ambos `@@unique`. El par lógico `(userId, requestKey)` lleva `map: "campaign_decisions_user_request_key_key"` y `(campaignRunId, versionAfter)` lleva `map: "campaign_decisions_run_version_after_key"`, en ese orden de columnas. El [argumento de mapeo físico de Prisma 7](https://www.prisma.io/docs/orm/v7/prisma-schema/data-model/database-mapping) se distingue de `name:`, que afecta al selector del cliente. Contrastar ambos nombres con el DDL y verificar un diff sin deriva en C2.2.

**Propiedad y enlace.** La FK no detectaría una confusión entre dos partidas del mismo usuario. El servidor obtiene el ID de partida de la ruta autorizada y del registro bloqueado, lo contrasta con el del recibo y lo incluye en la huella. La aplicación nunca acepta un identificador de grupo para decidir por una partida.

**Límite de la protección.** El trigger evita mutaciones accidentales de filas. [TRUNCATE](https://www.postgresql.org/docs/17/sql-truncate.html) no dispara los triggers de borrado por fila. El propietario con privilegios suficientes puede modificar el esquema. La retención y el borrado controlado de cuenta requieren una política propia en H8. No se incorpora un camino de borrado normal ni una excepción de pruebas en la API.

### 5.3. Comprobaciones del agregado

- Conservar la FK de propiedad del grupo, el índice parcial clásico, `gold = 0` en campañas y la asignación del protagonista vigente al slot 0. Cada acceso se delimita por el propietario y la partida. Un grupo ausente en una partida propia es corrupción. Una partida ajena devuelve `404` antes de evaluar su grupo.
- Un estado `ACTIVE` requiere el protagonista vigente de C1. `SUCCESSION_PENDING` admite cero vigentes y `ENDED` conserva la cardinalidad de C1. La lectura de un estado no jugable jamás habilita controles. C2 no genera esas dos situaciones. Si falta el protagonista en uno de esos estados no activos, se pasa `classId = null` a la proyección pasiva de 3.2 y se valida el par completo contra la unión de clases. Si `ENDED` conserva protagonista, se valida la terna de su clase y la API devuelve cero opciones igualmente. En `ACTIVE`, la ausencia del protagonista devuelve `500 CAMPAIGN_STATE_INCONSISTENT` antes de la proyección. Nunca se usa `null` para encubrir una ficha o clase inválida.
- En `1.0.0` exigir ausencia de nodo, de estado y de decisiones. En `1.1.0`, la revisión 0 exige raíz, variables iniciales e historial vacío. Dentro del piloto solo las decisiones cambian la versión. En revisión mayor que cero, la cadena empieza en la raíz y en 0, mantiene continuidad de versiones y nodos, y acaba en la revisión y el nodo presentes. Cada recibo debe resolver una arista real en su edición. Se comprueba la alcanzabilidad según 3.2 y la correspondencia de variables con las asignaciones históricas del tramo.
- El detalle toma el presente de las columnas de la partida. El detalle y la ejecución de una decisión nueva verifican la cadena previa completa del piloto según 6.4, sin usarla para reparar o generar el presente. La recuperación de un recibo confirmado sigue la vía independiente de replay. Un recibo ausente, una referencia no resoluble o una discrepancia propia producen `500 CAMPAIGN_STATE_INCONSISTENT`.
- **Límite de edición.** La igualdad entre número de recibos y revisión vale para el tramo C2 de `1.1.0`. No se impone con una restricción universal. C3 podrá consumir revisiones en otros comandos y deberá definir qué secuencias de revisiones y ediciones son válidas. Las lecturas de recibos individuales para replay se independizan de esa regla.
- Se reutiliza un único `Date` JavaScript, con precisión de milisegundos, para `campaign_runs.updated_at` y `campaign_decisions.created_at`. El instante se toma bajo bloqueo. Si es anterior a `campaign_runs.updated_at` previo o a `created_at` de la partida, se revierte la operación completa y se devuelve `500 CAMPAIGN_STATE_INCONSISTENT`. Quedan intactas la revisión y las fechas, sin consumir la clave. Se permiten instantes iguales. El orden lo dan las revisiones. El campo público `committedAt` identifica ese instante lógico compartido, sin pretender medir el instante físico de COMMIT. Un replay no actualiza ninguna fecha.

## 6. Contratos REST

### 6.1. Superficie pública

Todas las rutas usan la identidad de desarrollo y la política estricta de C1. Rechazan parámetros de consulta, cuerpos en GET y campos imprevistos en los objetos de entrada. Los UUID se representan en forma canónica minúscula con guiones. Las fechas públicas usan ISO 8601 UTC con milisegundos. La cabecera `Cache-Control: no-store` se exige en el listado y el detalle de partidas y en las dos respuestas correctas de decisiones. Se aplica también al catálogo para evitar ofrecer una edición retirada al abrir el formulario.

| Método y ruta                                      | Solicitud                                                                                     | Respuesta correcta                                                                                                                                 |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/campaigns`                               | Sin cuerpo                                                                                    | `200`, array raíz C1 de definiciones vigentes con sus vistas previas. En el piloto ofrece `last-bell@1.1.0` y las tres clases. No expone el grafo. |
| `GET /api/campaign-runs`                           | Sin cuerpo                                                                                    | `200`, array raíz C1, incluido `[]`. Orden descendente por creación e ID. Sin paginación ni historial.                                             |
| `POST /api/campaign-runs`                          | Clave de creación y `campaignId`, `contentVersion`, `protagonist` con solo `name` y `classId` | `201` al crear o `200` en replay. Único campo `campaignRunId` y `Location: /api/campaign-runs/{campaignRunId}`.                                    |
| `GET /api/campaign-runs/:campaignRunId`            | UUID de la partida                                                                            | `200`, detalle C1 con la propiedad adicional obligatoria `narrative`.                                                                              |
| `POST /api/campaign-runs/:campaignRunId/decisions` | UUID de ruta, una clave y el DTO de decisión                                                  | `200`, recibo estable. Después, Angular solicita el detalle actual.                                                                                |

El listado conserva `campaignRunId`, `campaignId`, `title`, `contentVersion`, `status`, `outcome`, `version`, `createdAt`, `updatedAt`, `endedAt` y `protagonist` (nulo o resumen `id`, `name`, `classId`, `level`). El detalle mantiene esos campos comunes, reemplaza el resumen del protagonista por `rulesetVersion`, `progressionMode`, `currentProtagonistId` y `party` conforme a C1 y añade `narrative`. La ficha del grupo mantiene su estructura original.

**Creación.** Se conserva la normalización Unicode y el SHA-256 de los bytes UTF-8 de la serialización JSON compacta de la lista ordenada `["create-campaign-v1", campaignId, contentVersion, normalizedName, classId]`. Una petición de creación C1 congelada se puede reintentar sin sustitución de versión. Las plantillas, validación de clase global frente a clase permitida y recuperación por `campaign_runs_user_creation_key_key` siguen siendo las de C1.

### 6.2. Detalle y proyección pública

La consulta del agregado propio, grupo y recibos usa una misma transacción de lectura `RepeatableRead`. No inicializa estados, cambia versiones, dispara efectos ni corrige datos. Las referencias de crónica se leen ordenadas por `version_after` ascendente y se proyectan en memoria en una sola lectura de historial. No se hace una consulta por opción.

Para la edición histórica `narrative` es literalmente `null`. Para la edición del piloto es el siguiente objeto cerrado.

| Campo           | Tipo                   | Contenido                                                                |
| --------------- | ---------------------- | ------------------------------------------------------------------------ |
| `currentNodeId` | ID                     | Solo el nodo actual.                                                     |
| `kind`          | `SCENE` o `CHECKPOINT` | Tipo del nodo actual.                                                    |
| `title`         | string                 | Título del nodo. El título de campaña permanece en el nivel superior.    |
| `paragraphs`    | string[]               | Fragmentos aplicables en orden de autoría.                               |
| `choices`       | opción pública[]       | Opciones visibles. Vacío en el checkpoint o fuera de `ACTIVE`.           |
| `recap`         | entrada pública[]      | Solo las líneas ya confirmadas con `showInRecap = true`. Vacío al crear. |

La **opción pública** contiene exactamente `choiceId` (ID), `label` (string), `enabled` (boolean) y `blockedReason` (string no vacío si está bloqueada, `null` si está habilitada). La **entrada pública** contiene exactamente `versionAfter` (entero positivo) y `text` (texto de crónica). Las revisiones visibles pueden tener saltos. El detalle nunca envía las variables, los predicados, los destinos posibles, las opciones ocultas, los efectos, las claves de petición, las huellas, el propietario ni el oro clásico.

**Ejemplo de aceptación.** En v3 tras rescatar a la barquera, el detalle de `refuge` incluye el párrafo de la barquera, `hear-ferrywoman` habilitada, `hear-lookouts` bloqueada con su motivo y `aid-wounded` habilitada, en ese orden. La crónica contiene una entrada con `versionAfter = 2`. Tras dar la alarma, desaparece `hear-ferrywoman` y se habilita `hear-lookouts`.

### 6.3. Decisión, huella y recibo

| Origen      | Campo             | Validación                                                                                         |
| ----------- | ----------------- | -------------------------------------------------------------------------------------------------- |
| Ruta        | `campaignRunId`   | UUID válido normalizado con el mismo criterio de C1.                                               |
| Cabecera    | `Idempotency-Key` | Una única línea con un UUID válido. Se normaliza el valor tras retirar espacios exteriores.        |
| Cuerpo JSON | `expectedVersion` | Número entero de 0 a 2.147.483.646 inclusive. Sin conversión de texto, booleanos ni valores nulos. |
| Cuerpo JSON | `choiceId`        | ID con el patrón y límite del apartado 3. Se conserva exactamente.                                 |

El cuerpo es un objeto estricto con esos **dos** campos. `nodeId`, destino, clase, estado, versión de contenido, cuenta, efectos y resultado calculado en el cliente son inválidos. La pareja revisión-opción basta para identificar la escena bajo el bloqueo de la partida.

**Huella canónica `campaign-decision-v1`.** Serializar como JSON compacto, con las reglas de `JSON.stringify`, la lista ordenada `["campaign-decision-v1", campaignRunId, expectedVersion, choiceId]`. El UUID de partida se normaliza a minúsculas, la versión es numérica y el ID de opción ya ha pasado su validación. Aplicar SHA-256 sobre los bytes UTF-8 sin BOM ni salto final y representar 64 hexadecimales minúsculos. El usuario y la clave forman la dirección de búsqueda. El UUID de partida forma parte de la huella y también se coteja explícitamente con el recibo.

| Vector de prueba     | Valor                                                                             |
| -------------------- | --------------------------------------------------------------------------------- |
| Serialización exacta | `["campaign-decision-v1","af54cf34-a78d-4272-8114-fa0e40331ba4",3,"aid-wounded"]` |
| SHA-256 esperado     | `f65a729d572d1b957bd7b985664f0cf5064e4002046c60f80cb84f7ebbd40705`                |

La primera ejecución y el replay devuelven exactamente los mismos campos, valores, estado `200 OK` y `Cache-Control: no-store`. El recibo consta de `decisionId` y `campaignRunId` (UUID), `choiceId` (ID), `versionBefore` y `versionAfter` (enteros consecutivos) y `committedAt` (fecha UTC del recibo). No hay booleano de replay, escena embebida ni revisión actual ajena al recibo. Una respuesta histórica v3 → v4 puede coexistir con un detalle actual v5.

### 6.4. Orden normativo de validación y transacción

El control de identidad de desarrollo de C1 permanece en el perímetro. Con identidad resuelta y una petición HTTP procesable, el orden de negocio es el siguiente.

1. **Transporte.** Reutilizar el helper de C1 para `Idempotency-Key` y `req.rawHeaders`. Si la lógica sigue dentro del parser de creación, extraerla una sola vez en C2.2 y usar la misma función en ambos POST, conservando el recorte exterior, la validación y la normalización actuales. Evitar un segundo recorte o parser. El helper recorre `req.rawHeaders` por pares nombre/valor en Node. Contar nombres `idempotency-key` sin distinguir mayúsculas. Exigir exactamente una aparición y un UUID. Rechazar líneas repetidas, incluso idénticas, y cualquier lista con coma. Probar envío directo y a través de Vite. Si un intermediario elimina una línea sin transmitirla, el servidor solo puede comprobar lo recibido.
2. **Ruta y DTO.** Validar UUID, ausencia de query y objeto estricto. Calcular la huella sin consultar el estado. Los errores sintácticos preceden a la consulta de propiedad.
3. **Propiedad.** En una transacción `ReadCommitted`, comprobar existencia por `(id, user_id)`. Una partida ajena o ausente produce el mismo `404`. No comprobar clave, versión, grupo o catálogo de otra cuenta.
4. **Bloqueo.** Releer con `FOR UPDATE` por el mismo par. Si desaparece, devolver `404`. No filtrar por revisión, nodo o estado en esta consulta. Usar los valores obtenidos después de la espera. Es la única fila de dominio preexistente que C2 bloquea expresamente.
5. **Replay.** Ya adquirido el bloqueo, realizar una **sentencia posterior** de búsqueda por `(user_id, request_key)`. Un recibo íntegro de la misma partida e intención devuelve su `200`, incluso tras nuevos avances, checkpoint o cierre. Una clave ligada a otra partida o a otra intención produce `409 IDEMPOTENCY_KEY_REUSED`. Comprobar partida, revisión anterior, opción y huella. La contradicción interna de un recibo propio de la misma partida produce `500`. No revelar qué otra partida usó la clave.
6. **Elegibilidad.** Si no hay recibo, ejecutar estrictamente los cuatro controles de la tabla siguiente. Resolver la edición fijada, nunca la última publicada. Una edición desconocida o un nodo ilegible es un fallo de integridad, distinto de una edición histórica conocida.
7. **Reglas.** Comprobar el agregado de la partida y su protagonista. Cargar la clase desde el grupo vinculado a esa misma cuenta y partida. Para **toda decisión nueva** que supere los pasos anteriores, validar dentro de la transacción **el par actual y la cadena previa completa**. Leer los recibos de esa cuenta y partida una vez, en orden ascendente de revisión. Contrastar continuidad desde la raíz, edición, aristas, condiciones, asignaciones y resultado con nodo, variables y revisión persistidos. En revisión 0 exigir historial vacío. El piloto tiene como máximo cinco recibos. En el detalle sin clase, comprobar que al menos una misma clase permitida es compatible con la cadena completa del tramo, sin inferir un protagonista ni mostrarlo. Una ruptura de integridad devuelve `500 CAMPAIGN_STATE_INCONSISTENT` antes de tramitar la elección. El replay termina en el paso 5. Los cuatro conflictos del paso 6 preceden a esta validación para claves nuevas. Validar la disponibilidad con el motor sobre el par persistido. Una opción inexistente en la escena, oculta o bloqueada produce el mismo `422 CHOICE_NOT_AVAILABLE`. Validar el par de destino antes de persistirlo.
8. **Escritura.** Con el instante único, actualizar el par, la fecha y la versión en un solo cambio condicionado por propietario, ID, edición fijada, `ACTIVE`, nodo de origen, revisión esperada y revisión menor que 2.147.483.647. Incrementar una vez en BD y exigir exactamente una fila. Insertar exactamente un recibo en esa transacción. Si el segundo paso falla, el avance también se revierte.
9. **Verificación y salida.** Releer partida y recibo dentro de la transacción y contrastar el destino, la revisión, el vínculo, los valores y las fechas. Confirmar antes de responder. Si falla el transporte tras el commit, la única evidencia para recuperar el resultado de esa intención es el recibo persistido.

| Prioridad tras el replay | Predicado                                          | Respuesta                       |
| ------------------------ | -------------------------------------------------- | ------------------------------- |
| 1                        | Edición conocida sin narrativa, como `1.0.0`       | `409 NARRATIVE_NOT_AVAILABLE`   |
| 2                        | `expectedVersion` difiere de la revisión bloqueada | `409 CAMPAIGN_VERSION_CONFLICT` |
| 3                        | Estado operativo distinto de `ACTIVE`              | `409 CAMPAIGN_NOT_ACTIVE`       |
| 4                        | El nodo actual es `CHECKPOINT`                     | `409 NARRATIVE_NOT_AVAILABLE`   |

Una pestaña v4 que envía otra intención cuando la partida ya está en v5 recibe conflicto de versión, incluso si la otra pestaña alcanzó el cierre. Una clave confirmada de v4 continúa recibiendo el recibo v4 → v5. El estado operativo se comprueba antes de exigir un protagonista activo. Las validaciones específicas de una escena nunca deben adelantar un error de opción a estos cuatro controles.

**Límite INT4.** La última revisión admisible como entrada es 2.147.483.646. El resultado máximo representable es 2.147.483.647. Con el máximo almacenado, una petición nueva con ese valor es inválida en el DTO y una revisión inferior es obsoleta. El replay válido del avance que consumió la última revisión sigue siendo posible. Tras un bloqueo y una comparación válidos, cero filas afectadas es una inconsistencia inesperada y revierte la operación. Un `22003` imprevisto se trata como fallo interno, jamás como confirmación. Las pruebas del extremo numérico aíslan el adaptador de persistencia del límite real de cinco pasos del piloto.

**Bloqueos.** El orden relativo reservado es `Party → CampaignRun → AdventureRun → Combat → Characters`, con personajes ordenados por UUID. C2 solo modifica la partida e inserta el recibo. Las lecturas ordinarias de grupo y clase son suficientes porque no existe mutación concurrente de la composición en campaña en C2. Si un comando futuro cambia grupo y partida, deberá adquirir primero `Party` y revalidar el candidato. Nunca se escala a un bloqueo de grupo después de bloquear la partida.

### 6.5. Colisiones y relectura independiente

Con [Read Committed](https://www.postgresql.org/docs/17/transaction-iso.html), cada sentencia obtiene su propia vista. Después de una espera por [bloqueo de fila](https://www.postgresql.org/docs/17/explicit-locking.html), la búsqueda separada del recibo puede ver el commit ganador. Una comprobación realizada solo antes de bloquear dejaría abierta la carrera.

```mermaid
flowchart TD
    O["Propiedad válida"] --> L["Bloquear la partida"]
    L --> K{"¿Existe clave en la cuenta?"}
    K -->|Sí| M{"¿Coincide la intención?"}
    M -->|Sí| R["200 · recibo original"]
    M -->|No| X["409 · clave reutilizada"]
    K -->|No| V["Aplicar precedencia y validar elección"]
    V -->|Admisible| W["Actualizar partida e insertar recibo"]
    W -->|Commit| S["200 · recibo nuevo"]
    W -->|Colisión única identificada| B["Rollback completo"]
    B --> Q["Releer fuera de la transacción"]
    Q -->|Ganador válido| M
    Q -->|Ausente o incoherente| E["500 · inconsistencia"]
```

Con dos partidas A y B de la misma cuenta no hay bloqueo de fila compartido. Si ambas peticiones superan la búsqueda inicial e intentan confirmar la misma clave, la carrera se decide en **`UNIQUE(user_id, request_key)`**. La perdedora revierte su propia actualización. Si la segunda búsqueda ya ve el recibo de la primera, puede rechazarlo antes de intentar insertar. Ambos recorridos deben acabar con un solo avance en una de las partidas.

- La captura rodea a la transacción completa. La relectura ocurre **después** del rollback y fuera del cliente transaccional abortado.
- Con `pg` nativo se exige `23505` y el nombre exacto de `constraint`. Con PrismaPg 7.10.0 se debe verificar en PostgreSQL real el `P2002` de `CampaignDecision`, la ruta `meta.driverAdapterError.cause`, `kind = UniqueConstraintViolation`, `originalCode = 23505` y `constraint.index = campaign_decisions_user_request_key_key`. C1 observó este patrón para su índice de creación. Los metadatos de la nueva tabla son una prueba pendiente y obligatoria.
- Ante metadatos distintos, documentar la forma estructurada real y exigir siempre el nombre físico completo. Se prohíbe reconocer la colisión por texto libre, lista de campos, sufijos, la PK, el índice de versión o el de creación de C1.
- Revalidar la propiedad solicitada y releer una vez por cuenta y clave en una lectura nueva. Devolver `200` si coincide o `409 IDEMPOTENCY_KEY_REUSED` si difiere. Si se perdió la propiedad, `404`. Si falta el ganador pese a la colisión identificada o el recibo propio está corrupto, `500`. Un fallo transitorio clasificado al releer produce `503`. No se repite la escritura.
- Ningún rechazo consume una clave nueva. No hay reserva previa de claves, `upsert`, omisión de duplicados ni confirmación parcial. La validez del recibo dura lo que dure el historial de la partida.

### 6.6. Errores HTTP

Se mantiene el formato común de errores de C1 y su pipeline de NestJS. El discriminante contractual es `code` y el texto público es `message`. El cliente se guía por estado y código, nunca por el texto. Ningún error devuelve SQL, stack, estado oculto, claves o datos de otras partidas.

| HTTP | Código                        | Caso y recuperación                                                                                                      |
| ---- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 400  | `INVALID_IDEMPOTENCY_KEY`     | Cabecera ausente, repetida, lista o UUID inválido. Revisar transporte.                                                   |
| 400  | `INVALID_CAMPAIGN_RUN_ID`     | Identificador de ruta mal formado. Corregir la navegación.                                                               |
| 400  | `INVALID_REQUEST`             | Cuerpo, query, formato, rango o campos inesperados. En creación incluye clase global inválida.                           |
| 403  | `DEV_ACCESS_DISABLED`         | Identidad provisional deshabilitada fuera de desarrollo.                                                                 |
| 404  | `DEV_USER_NOT_FOUND`          | Usuario provisional no resoluble.                                                                                        |
| 404  | `CAMPAIGN_RUN_NOT_FOUND`      | Ajena o inexistente, indistinguibles. Volver al listado.                                                                 |
| 404  | `CAMPAIGN_NOT_FOUND`          | Creación para campaña inexistente.                                                                                       |
| 409  | `IDEMPOTENCY_KEY_REUSED`      | Clave confirmada para otra intención. No inferir el destino ni generar otra solicitud automática.                        |
| 409  | `CAMPAIGN_CONTENT_CHANGED`    | Creación nueva contra edición retirada. Recargar catálogo y confirmar una nueva intención.                               |
| 409  | `NARRATIVE_NOT_AVAILABLE`     | Edición histórica o checkpoint vigente. Releer detalle.                                                                  |
| 409  | `CAMPAIGN_VERSION_CONFLICT`   | Otra intención avanzó la partida. Releer antes de permitir elegir.                                                       |
| 409  | `CAMPAIGN_NOT_ACTIVE`         | Estado operativo incompatible en revisión vigente. Mostrar detalle en lectura.                                           |
| 422  | `CLASS_NOT_AVAILABLE`         | Clase global válida excluida por la campaña en una creación nueva.                                                       |
| 422  | `CHOICE_NOT_AVAILABLE`        | Opción sintácticamente válida pero inadmisible. Recargar opciones sin revelar requisitos ocultos.                        |
| 500  | `CAMPAIGN_STATE_INCONSISTENT` | Agregado, estado, recibo o persistencia incoherentes. Bloquear los avances y registrar diagnóstico interno sin secretos. |
| 503  | `DATABASE_UNAVAILABLE`        | Fallo transitorio de persistencia clasificado. Conservar la intención si el resultado del envío es incierto.             |

### 6.7. Matriz de concurrencia normativa

Cada caso parte de opciones legales en la revisión indicada, salvo cuando se especifica otra cosa. «Misma intención» exige igualdad de clave y datos canónicos. Los resultados incluyen el estado tras terminar ambas transacciones.

| Escenario                                                            | Resultado observable                                                | Invariante persistente                                                                          |
| -------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Misma partida, misma K1, mismo cuerpo simultáneo                     | Dos `200` con recibo idéntico                                       | Una revisión y una fila. La segunda petición espera y relee.                                    |
| Misma partida, K1 y dos opciones distintas                           | Un `200` y un `409 IDEMPOTENCY_KEY_REUSED`                          | Gana una sola opción. La clave prevalece sobre la versión.                                      |
| Misma partida, K1 y K2, misma revisión, opciones iguales o distintas | Un `200` y un `409 CAMPAIGN_VERSION_CONFLICT`                       | Una revisión. El intento perdedor carece de recibo.                                             |
| Misma cuenta, partidas A y B, K1 simultánea                          | Un `200` y un `409 IDEMPOTENCY_KEY_REUSED`                          | Una partida sin cambios, incluida su fecha. Forzar el camino de colisión física en integración. |
| Misma cuenta, A y B, claves distintas                                | Dos `200`                                                           | Independencia sin espera por bloqueo de usuario o grupo compartido.                             |
| Dos cuentas, partidas propias, misma K1                              | Dos `200`                                                           | Dos recibos independientes. Ninguna clave cruza cuentas.                                        |
| Partida ajena con una clave ya usada por el solicitante              | `404 CAMPAIGN_RUN_NOT_FOUND`                                        | No se revela el recibo ni la versión.                                                           |
| K1 confirmada en v3, luego v5 y replay idéntico                      | `200` con el recibo v3 → v4, seguido de detalle v5                  | Sin cambios de fechas, revisión, contenido ni crónica.                                          |
| K1 nueva sobre checkpoint o estado cerrado con revisión anterior     | `409 CAMPAIGN_VERSION_CONFLICT`                                     | Con revisión actual se aplica la regla del estado o del nodo.                                   |
| Fallo antes del commit con otra petición esperando                   | La primera revierte. La segunda puede ganar si sigue siendo válida. | Sin clave huérfana ni avance parcial.                                                           |

## 7. Angular en `/campaigns/:campaignRunId`

### 7.1. Composición de la página

La URL identifica la partida. El store de detalle vive en la página, conserva un único detalle confirmado y deriva de él escena, opciones, ficha y crónica con Signals y `computed`. El cliente HTTP conserva la responsabilidad de transporte. La interfaz nunca ejecuta condiciones ni simula el resultado de una elección.

- **Escena.** Título y párrafos en el orden recibido, opciones debajo. Cada opción habilitada envía una intención al activarla. Las bloqueadas muestran razón textual asociada y las ocultas carecen de representación en el DOM. Se evita duplicar el texto narrativo en regiones vivas.
- **Ficha y crónica.** La ficha existente se mantiene accesible. La crónica inline puede plegarse, conserva el orden del servidor y no muestra avances instrumentales. La ficha de un solo personaje debe seguir funcionando en 320 px.
- **Histórica.** Aviso «Esta partida pertenece a la edición 1.0.0 y se conserva en modo de lectura». Acción «Crear una partida nueva» hacia `/campaigns/new`, sin clonar la ficha ni enviar solicitudes al pulsar el enlace.
- **Checkpoint.** Mostrar título, consecuencia y aviso del apartado 4.3, ficha, crónica y enlace al listado. No presentar victoria, derrota, XP ni botón de avance. Una partida en `ACTIVE` puede carecer de acciones.
- **Accesibilidad.** Foco en el título al aceptar una escena nueva, controles nativos, Tab y Enter, estado de envío y sincronización anunciado con `aria-live="polite"`, motivo asociado a cada bloqueo y errores visibles con acción de recuperación. Evitar dobles activaciones por teclado. Respetar movimiento reducido y reflujo de 320 a 1440 px.

### 7.2. Máquina de estados

Una fase discriminada gobierna los envíos. El detalle previo puede mantenerse visible durante una sincronización de la **misma** partida, marcado como pendiente. Un cambio de partida retira el contenido anterior inmediatamente.

| Fase         | Entrada y comportamiento                                                                                       | Salidas permitidas                                                                                                                |
| ------------ | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `loading`    | Entrada inicial o cambio de ID. Leer intención local y solicitar detalle.                                      | Con intención pendiente, `uncertain`. Sin ella, clasificar detalle. Fallo de lectura, `error`.                                    |
| `ready`      | Detalle activo con escena y al menos una opción habilitada.                                                    | Una elección válida pasa a `submitting`. Actualización explícita o reactivación pasa a `syncing`.                                 |
| `submitting` | Guardar la intención antes del envío. Bloquear todas las opciones también en el store.                         | Recibo válido o rechazo que exige releer, `syncing`. Transporte incierto, `uncertain`. Error definitivo, `error`.                 |
| `uncertain`  | Existe una intención sin resultado fiable. Se puede consultar el detalle, pero sus opciones quedan bloqueadas. | «Reintentar la decisión pendiente» envía la misma intención. «Descartar el seguimiento y actualizar» exige confirmación y un GET. |
| `syncing`    | Esperar el GET autorizado con el suelo de versión. Nunca dispara un POST.                                      | Clasificar el detalle, mantener `uncertain` si queda intención o pasar a `error` de lectura.                                      |
| `historical` | Edición conocida sin narrativa.                                                                                | Listado o nueva partida independiente.                                                                                            |
| `checkpoint` | Edición narrativa activa con cierre del tramo.                                                                 | Listado o consulta.                                                                                                               |
| `inactive`   | Estado operativo distinto de `ACTIVE` en la edición narrativa.                                                 | Vista pasiva y listado. C2 no expone sucesión ni una resolución de final.                                                         |
| `error`      | Indicar si falló la lectura, el contrato, la identidad o la integridad.                                        | Reintentar GET cuando proceda o volver al listado. Si existe incertidumbre conservada, restaurar su flujo antes de elegir.        |

Tras resolver una intención, clasificar el detalle por este orden. Primero, edición histórica. Después, estado operativo inactivo. Por último, checkpoint o escena jugable. La presencia de una intención sin resolver tiene prioridad sobre los controles de estas vistas. Un detalle incoherente no habilita acciones.

### 7.3. Identidad de intención y `sessionStorage`

Se mantiene `rpg.pending-campaign-creation` de C1 sin mezclarlo con las decisiones. Para una decisión se usa una entrada por partida y pestaña bajo **`rpg.pending-campaign-decision:<campaignRunId>`**, con el UUID canónico de la URL. El valor es un único objeto JSON estricto.

| Campo           | Tipo y valor                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| `formatVersion` | Número literal 1.                                                                                                     |
| `campaignRunId` | UUID normalizado. Debe coincidir con la clave de almacenamiento y el contexto de la petición.                         |
| `requestKey`    | UUID generado para esta intención mediante el generador criptográfico del navegador. Se envía como `Idempotency-Key`. |
| `payload`       | Objeto congelado con solo `expectedVersion` y `choiceId`, exactamente como se envió.                                  |

No se persisten la escena, variables, fichas, resultados, claves de cuenta ni un token de autenticación. No se usa `localStorage`. Al cambiar de identidad en H8 habrá que separar o invalidar las intenciones locales de la sesión anterior.

1. Desde `ready`, verificar otra vez ID, versión y opción habilitada. Cambiar de fase de forma síncrona. Generar K1 una sola vez, guardar el registro y comprobar que se puede recuperar antes de emitir el POST. Si falla el almacenamiento, detener el envío y comunicar el motivo.
2. Al restaurar tras F5, Atrás o nueva entrada, validar esquema y pertenencia. Un registro mal formado nunca se envía ni se pisa automáticamente. Ofrecer retirada explícita de la entrada afectada y lectura nueva. No sustituir la revisión congelada por la del GET.
3. Un recibo `200` solo es aceptable si el contexto local aún corresponde a esa intención, IDs y opción coinciden, `versionBefore` coincide con la petición y `versionAfter` es su sucesora. Elevar el suelo de revisión, retirar solo la entrada coincidente y solicitar detalle. Si falla ese GET, reintentar únicamente la lectura. Una respuesta 2xx ilegible o contradictoria conserva la intención para diagnóstico. Si falla la eliminación local después de confirmar, no se permite sobrescribir una entrada dudosa ni se envía otra decisión hasta recuperar el almacenamiento. Un replay posterior de la misma clave sigue siendo seguro.
4. Red caída, timeout, interrupción del proceso, 5xx o cancelación de transporte sin confirmación conservan K1. Ningún reintento de POST es automático. Un reintento de K1 puede ejecutar por primera vez la opción si la solicitud original nunca llegó y aún sigue vigente. La interfaz lo advierte.
5. Con `409 CAMPAIGN_VERSION_CONFLICT` de la misma intención, retirar K1, avisar de la actualización y sincronizar antes de volver a decidir. Ante `IDEMPOTENCY_KEY_REUSED`, descartar la asociación local inválida, comunicar conflicto y releer. Los restantes `409` y el `422` conducen a una lectura nueva sin reenviar la elección.
6. Un `400` requiere corregir el contrato. Un `403` o `404` bloquea la interacción y retira de la vista los datos no autorizados. Estos errores de transporte o identidad, si llegan al reintentar una decisión ya incierta, no demuestran que la primera solicitud fallara. Se conserva la intención aislada hasta recuperarla o descartarla expresamente.
7. Descartar significa dejar de seguir K1 en esa pestaña. **No cancela una transacción en curso.** Se elimina exclusivamente la entrada que todavía coincide con K1, se exige un GET y una nueva elección deliberada para generar K2. Si K1 todavía gana la carrera, la versión protege frente a K2 enviada desde la misma revisión. No existe deshacer.
8. Una pestaña duplicada puede arrancar con una copia de la intención. Cada pestaña la gestiona de forma independiente. Dos reintentos de esa K1 quedan cubiertos por el recibo del servidor. Otras pestañas pueden tener sus propias K2 y se arbitran por revisión.

### 7.4. Caso crítico de recuperación

**Una lectura adelantada informa de la revisión. El recibo identifica quién la produjo.** Si K1 partió de v3 y un GET devuelve v4, dos pestañas podrían incluso haber elegido la misma opción. Ni la escena ni la crónica demuestran la identidad de la solicitud.

```mermaid
sequenceDiagram
    participant A as Pestaña A
    participant S as API
    participant D as PostgreSQL
    A->>S: K1 con v3 y una opción
    S->>D: Intento de avance
    Note over A,S: No llega una respuesta fiable
    A->>S: GET tras recargar
    S-->>A: Detalle v4
    Note over A: Conservar K1 y bloquear opciones
    A->>S: Reintento explícito de K1 con v3
    S->>D: Bloquear y buscar el recibo
    alt Ganó K1
        D-->>S: Recibo v3 a v4
        S-->>A: 200 con el mismo recibo
    else Avanzó otra clave y K1 nunca confirmó
        D-->>S: Sin recibo de K1 y revisión v4
        S-->>A: 409 CAMPAIGN_VERSION_CONFLICT
    end
    A->>S: GET tras resolver y retirar K1
    S-->>A: Detalle vigente de revisión al menos v4
```

El caso supone una K1 legítima y exclusiva de esa intención. Una clave reutilizada con otra carga se clasifica separadamente. Si el detalle ya está en v5 y llega el recibo original de v4, se conserva v5 como mínimo.

### 7.5. Carreras, revisión mínima y BFCache

- **Cambio de ID.** Observar `paramMap` y cancelar las lecturas anteriores con `switchMap`. Al cambiar de `campaignRunId` incrementar la generación de página y reiniciar siempre `minVersion` a 0, retirar detalle, error y selección previos y restaurar solo la clave de la partida entrante. A v5 → B v0 debe aceptar B v0. En A → B → A, la segunda A pertenece a una generación distinta de la primera.
- **Mismo ID.** Cada GET lleva generación e identificador de lectura. Aceptar solo la última solicitud válida cuyo `campaignRunId` coincida y cuya revisión alcance `minVersion`. El suelo es el máximo de la última revisión aceptada en esa generación y de todas las `versionAfter` confirmadas en ella. Una respuesta menor jamás reemplaza el estado. Solicitar una sola lectura fresca adicional y, si persiste, exponer un error de sincronización recuperable. Ningún bucle de sondeo.
- **K1 frente a K2.** Cada callback de envío comprueba generación, partida, identificador del intento en vuelo y clave. Antes de borrar el registro verifica de nuevo la clave y la carga almacenadas. Una respuesta, error o finalización tardía de K1 carece de autoridad para limpiar K2, desbloquear controles o iniciar un GET del contexto nuevo. Una suscripción cancelada no garantiza que el servidor revierta un POST.
- **BFCache.** En `pageshow.persisted` invalidar operaciones antiguas, volver a leer la intención de la pestaña, bloquear opciones y pedir detalle fresco. Si se conserva el mismo ID se mantiene el suelo de revisión conocido. Una reactivación no genera POST ni una segunda lectura inicial redundante. La cabecera HTTP por sí sola no sustituye este control.
- **Destrucción.** Limpiar suscripciones, listeners y callbacks con el ciclo de vida de la página. El router puede reutilizar la instancia entre IDs. La protección por generación y la cancelación deben funcionar incluso sin destrucción.

La creación sigue usando el comportamiento K1/K2 de C1. Si se restaura una creación congelada de `1.0.0`, se ofrece reenviar exactamente esa edición o descartar la intención. La actualización del catálogo por sí sola no edita la intención. El primer caso puede recuperar una creación histórica con `200` o recibir `409 CAMPAIGN_CONTENT_CHANGED` si nunca se confirmó.

## 8. Integridad, migración y despliegue

### 8.1. Tres fronteras de comparación

`campaign-integrity.ts` debe conservar el algoritmo de C1. Cada manifiesto se captura en UTC dentro de `REPEATABLE READ READ ONLY`, con identidad efectiva, historial, columnas explícitas, recuentos, PK, huellas por fila, por tabla y global. Mantener el orden por PK, la ordenación recursiva de claves de objetos, el orden de arrays, los valores nulos, fechas y snapshots completos. En `adventure_rewards` la PK es `adventure_run_id`. La nueva tabla se ordena por `id`. Los metadatos de captura se registran aparte de la huella de datos. El lector conserva la tolerancia de C1 a un único BOM UTF-8 inicial.

| Frontera          | Proyección exacta                                                                                                                                                                                                 | Comparación                                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 7C · seis tablas  | `users`, `parties`, `characters`, `adventure_runs`, `combats`, `adventure_rewards`. Excluir únicamente las columnas posteriores `parties.campaign_run_id` y `characters.protagonist_ordinal` de esas seis tablas. | Mismas filas y columnas históricas que antes de C2. Véase la salvedad de las copias con campañas.                  |
| C1 · siete tablas | Las seis con todas sus columnas C1 y `campaign_runs` con todas sus columnas de C1. Excluir solo `current_node_id`, `narrative_state` y la tabla `campaign_decisions` de la forma C2.                              | Toda la proyección debe coincidir con la referencia previa a la quinta migración, incluidas las partidas antiguas. |
| C2 · ocho tablas  | Las siete ampliadas y `campaign_decisions` con todas las columnas.                                                                                                                                                | Huella nueva calculada tras el ensayo. La base real debe reproducirla antes de admitir escrituras de juego.        |

**Importante.** Proyectar columnas antiguas no elimina las filas de grupo y personajes incorporadas después de 7C. Cada copia con campañas o recompensas preparadas usa su propia referencia anterior. La huella histórica publicada de seis tablas se exige cuando el conjunto de partida sea el de cierre conocido. No se filtran filas para fabricar una coincidencia. Una vista auxiliar de filas clásicas, si se usa para contrastar aislamiento, se identifica por separado.

- **`pre`** sobre esquema C1. Congelar ambas proyecciones de seis y siete tablas, inventario de migraciones y referencia de actividad. Comprobar la identidad, las cuatro migraciones históricas, los recuentos y ausencia de objetos C2. Guardar identificadores y huellas individuales de las partidas `1.0.0`.
- **`post`** inmediatamente después de migrar. Exigir cinco migraciones correctas, las primeras cuatro intactas, cero recibos nuevos y coincidencia de las dos proyecciones previas. Para **cada** fila antigua `1.0.0` verificar la misma PK, todas las columnas previas, versión, timestamps, estado, titular, clave y huella de creación, grupo y personajes. Exigir además nodo y JSONB SQL `NULL` y cero decisiones. Comparar conjuntos de IDs en ambos sentidos. El verificador jamás exige que `campaign_runs` esté vacía por definición. Calcular la huella completa de ocho tablas.
- **`full`** sobre esquema C2. Incorporar las ocho tablas y las cinco migraciones. Admitir actividad narrativa legítima posterior. En instalación limpia no se inventa una referencia histórica. Conservar reproductibilidad de los manifiestos de C1 y distinguir el ámbito y la versión de cada proyección.
- **Control independiente de DDL.** Las huellas de dominio no certifican índices, FK, triggers, funciones o restricciones. Verificar sus definiciones y su comportamiento en PostgreSQL. Un diff Prisma sin deriva no demuestra por sí solo la existencia de todos los objetos manuales.

### 8.2. Ensayo en la rama

La base habitual `rpg_web` queda protegida durante toda la implementación. Solo se permiten identificación, lectura y respaldo verificado. Nunca dirigir a ella migraciones de C2, servidores de la rama, seed, pruebas o comandos administrativos de modificación. Verificar el destino efectivo de cada proceso, incluidas conexiones auxiliares y shadow DB, antes de permitir escrituras.

| Base temporal            | Fin y evidencia                                                                                                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Limpia                   | Aplicar desde cero las cinco migraciones y contrastar esquema final, restricciones, disparador e instalación de clientes.                                                                                                               |
| Restauración C1          | Restaurar un respaldo verificado del conjunto de cierre. Comparar las dos proyecciones antes y después y guardar la huella completa del ensayo.                                                                                         |
| Compatibilidad histórica | Con esquema y aplicación C1, preparar partidas reales `1.0.0` de dos cuentas, una clave con respuesta perdida y recibos clásicos de 7B. Congelar su propio `pre`. Migrar y comprobar cada fila, replay histórico, grupos y recompensas. |
| Integración y Chrome     | Separar los datos mutables de pruebas de la copia que sirve para comparar huellas. Reinicios, carreras y datos de navegador usan únicamente destinos desechables.                                                                       |
| Sombra independiente     | Base vacía identificada y dedicada a las herramientas que la requieran. Nunca compartirla con una restauración, el origen ni el ensayo.                                                                                                 |

Crear la migración en temporal con generación sin aplicación automática y revisión manual previa. Verificar DDL transaccional, nombres físicos, precisión, nulabilidad, restricciones, orden, trigger y ausencia de reescrituras de datos previos. Confirmar cuatro archivos históricos idénticos y el nuevo SQL con finales LF. Desplegar sobre copias mediante el mecanismo de migraciones del repositorio. Prohibidos `db push`, reset de la base habitual y cambios retrospectivos de migraciones.

### 8.3. Despliegue manual posterior a la revisión y fusión

Esta sección fija los controles del procedimiento. El runbook operativo de C2 deberá concretar las órdenes verificadas en la implementación. Los bloques de C1 estaban preparados para pasar de tres a cuatro migraciones y sus recuentos no son válidos para C2.

1. En `main` limpio, fijar el SHA revisado, versiones de Node, npm, Prisma y herramientas PostgreSQL, incluidas las llamadas npm anidadas. Detener API, frontend en desarrollo y demás escritores. Confirmar servidor, puerto, usuario, esquema, base y versión efectivos. La referencia de C1 era `127.0.0.1:5432`, `rpg_local`, `public`, PostgreSQL 17.12. Verificar ausencia de otras sesiones y cualquier cambio de entorno.
2. Obtener `pre` de la base real, actividad, listado de migraciones terminadas y checksums. Ante diferencias frente al cierre documentado, detenerse y conciliar antes de escribir. Generar un **respaldo nuevo** con `pg_dump` en formato personalizado fuera del repositorio, registrar SHA-256 e inventario y conservarlo fuera de carpetas efímeras.
3. Identificar la copia por nombre único y OID. Restaurar el respaldo en una base vacía propia con abandono ante error. Contrastar historial y ambas proyecciones. Solo entonces ensayar la quinta migración, validar metadatos y restricciones, diff con código de salida efectivo, `post`, huella completa y compilación de la API. Mantener intacta la copia de referencia. Los ensayos de escritura se hacen en otra base.
4. Volver a identificar `rpg_web` y comprobar que la revisión Git, el manifiesto justo anterior, la actividad y el hash del dump coinciden. Formular una confirmación humana explícita del destino antes de desplegar la única migración esperada.
5. Tras la autorización, comprobar las cinco migraciones, cero deriva, DDL manual, `post` y ambas proyecciones. Exigir igualdad de la nueva huella de ocho tablas entre ensayo y destino habitual antes de arrancar la API compilada.
6. Con la API compilada y sin servidor de desarrollo, probar únicamente lecturas de salud, grupo, aventuras, catálogos, listado, partidas históricas existentes y actividad clásica. Validar `last-bell@1.1.0` como vigente y la lista real contra `pre`. Si sigue vigente la referencia de C1, se espera `[]`, un intento activo y un combate activo con los mismos IDs, versión 0 y fase. Un `204` sería incorrecto en ese escenario. Contrastar siempre la referencia capturada, también si la actividad cambió de forma legítima.
7. Detener el servidor, repetir `full` y demostrar que los GET no escribieron. Conservar los manifiestos, respaldo privado, hashes y evidencias HTTP. Retirar individualmente solo las copias autorizadas después de verificar nombre, OID, propietario, destino y ausencia de sesiones. Confirmar su desaparición. Registrar la huella completa C2 como nueva referencia.

**Ante cualquier discrepancia** mantener los escritores detenidos, conservar copia, respaldo y diagnósticos y determinar si la quinta migración llegó a confirmarse. Un fallo posterior al commit exige revisar por separado el estado de Prisma y de PostgreSQL. No reintentar a ciegas, cambiar huellas de referencia, hacer una restauración destructiva ni retirar copias pendientes de diagnóstico.

## 9. Plan de pruebas

### 9.1. C2.1 · Motor y catálogo

- Recorrer las once aristas, las cuatro combinaciones por clase y las 42 ternas alcanzables. Contrastar nodo, textos visibles, orden, opciones, variables, destino y crónica con el oráculo. Las rutas por enfermería deben distinguirse también después de cerrar y volver a abrir.
- Probar la proyección con clase nula en `flood`, `refuge` y `refuge-secured`, un par exclusivo de una clase y un par imposible. Conservar los fragmentos independientes de clase y exigir opciones vacías. Rechazar la aplicación con clase nula. Verificar el motivo público de `hear-lookouts` por igualdad literal, sin punto final.
- Verificar que la carga interna de `1.1.0` se valida al arrancar y que solo `1.0.0` se ofrece como vigente en C2.1. La publicación y el cambio de expectativas de creación pertenecen a C2.2.
- Repetir proyección sobre entradas congeladas y conservar igualdad profunda. Probar JSON ida y vuelta, reanudación, independencia de dos estados recién creados y ausencia de efectos en proyecciones o rechazos.
- Rechazar tipos desconocidos, `BRANCH`, contadores, predicados arbitrarios, campos extra, símbolos fuera del enum, booleanos textuales, duplicados, destinos colgantes, efectos contradictorios, textos interpolados, límites excedidos y estado con claves faltantes o adicionales.
- Grafos de prueba pequeños. Aceptar nodo exclusivo de Mago alcanzable en la unión. Rechazar el mismo grafo si el Guerrero se queda únicamente con opciones bloqueadas. Cubrir callejón por variables tras reconvergencia, nodo huérfano, ciclo oculto por condición imposible, autoarista, fragmento imposible, escena sin texto, checkpoint con salida y exceso de presupuesto de exploración.
- Confirmar que retirar etiquetas editoriales conserva todas las transiciones y que el valor de `showInRecap` altera exclusivamente la proyección histórica. Revisar a mano los once textos para detectar atribuciones indebidas tras una futura sucesión.

### 9.2. C2.2 · API y regresiones de C1

| Familia heredada                                | Adaptación obligatoria                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catálogo y plantillas                           | Actualizar la edición vigente en expectativas de catálogo, previsualización, clase restringida y creación correcta. Conservar las tres clases, seis atributos, PG, recursos, ordinal y slot. Resolver la edición histórica por la pareja exacta.                                                                      |
| Creación e idempotencia                         | Revisar casos que antes usaban `1.0.0` como versión nueva, fixtures con versión obsoleta y vectores de huella. Mantener el vector histórico. Repetir creación confirmada de `1.0.0` con `200` y mismo `Location`, incluida una restauración posterior a cambiar el catálogo. Nueva intención de esa versión da `409`. |
| Controladores, servicio, repositorio y mapeador | Adaptar comparaciones de DTO completos al nuevo campo del detalle y a los dos campos de persistencia. Conservar array raíz, propiedad, `no-store`, filtros y exclusión de secretos. Validar creación en v0 y rollback tras cada inserción.                                                                            |
| Integración C1                                  | Revisar `integrity.db-spec.ts`, `campaign-runs.db-spec.ts`, `campaign-concurrency.db-spec.ts` y `classic-isolation.db-spec.ts`. Cambiar solo el supuesto de edición vigente, recuentos de esquema y casos necesarios para probar la compatibilidad.                                                                   |
| Angular, pruebas HTTP y documentación           | Revisar mocks y comparaciones exactas de catálogo, detalle, creación pendiente, payload tras F5, listado, regresiones de Chrome y validación HTTP del runbook. La versión histórica debe seguir apareciendo en los fixtures que realmente representan C1.                                                             |

Inventariar las referencias a `last-bell` y `1.0.0` por contexto antes de editar. Una sustitución global rompería los recorridos históricos y podría alterar versiones de contenido clásico. Las pruebas nuevas de API cubren los siguientes puntos.

- Cabecera válida, ausente, repetida idéntica, repetida distinta, capitalización mixta, lista con coma y UUID equivalente. Usar líneas HTTP reales, tanto directas como por proxy. Un rechazo no genera recibo. Volver a probar tras incorporar un proxy inverso de producción.
- DTO, UUID, parámetros inesperados, huella exacta y orden de propiedades. Una huella cambia al variar partida, opción o revisión. Cubre `-1`, fracción, cadena, booleano, `null`, máximo admisible, máximo de INT4 y valor superior. Comprobar filtros y respuestas uniformes, incluida la opacidad de `422`.
- Precedencia combinada de propiedad, replay, edición, revisión, estado y nodo. Casos dobles especialmente relevantes son partida ajena con clave conocida, histórico con versión obsoleta, replay tras checkpoint y nueva intención obsoleta sobre `ENDED` o checkpoint. Los estados de otros hitos son fixtures de prueba.
- En C2.2, verificar `ACTIVE` sin protagonista y regresión temporal con `500 CAMPAIGN_STATE_INCONSISTENT`. Comprobar el rollback y el caso de fechas iguales. Una cadena rota con par actual alcanzable impide una nueva decisión, incluso si la opción sería legal. El replay íntegro de una clave confirmada sigue resolviéndose en el paso 5. Probar los estados de lectura sin protagonista y la reutilización del helper de cabeceras en ambos POST.
- Proyección con variables o recibos dañados, clase inválida, protagonista o grupo ausentes, contenido sin resolver, cadena discontinua y fecha regresiva. Respuesta controlada sin corrección implícita. Probar `503` clasificado y que el cliente no confunda el `502` del proxy con una respuesta de negocio.

### 9.3. C2.2 · PostgreSQL real

1. Ejecutar el ensayo del apartado 8 y probar directamente las restricciones. Casos negativos de par parcial, JSON `null`, `{}`, claves ausentes, arrays, versión textual `"1"`, literales JSONB `1.0` y `1.00` introducidos directamente sin reserialización de JavaScript, versión numérica distinta, objeto de variables nulo, FK cruzada, huella incorrecta, revisión fuera de rango y salto de revisión. Probar también el par SQL nulo permitido, la versión numérica 1 y el último par de enteros válido.
2. Verificar el `map:` y nombre físico de ambos índices únicos, el diff limpio y que los intentos de actualizar o borrar recibos fallan. Comprobar `TRUNCATE` solo mediante revisión de la definición o en un objeto desechable aislado. No utilizarlo como limpieza de tablas compartidas. Las pruebas de inmutabilidad se aíslan con rollback o bases desechables.
3. Ejecutar **toda la matriz del apartado 6.7** con conexiones independientes. Sincronizar transacciones con barreras de prueba y observar esperas mediante [`pg_blocking_pids`](https://www.postgresql.org/docs/17/functions-info.html) en una conexión de observación. Identificar los PID esperados, fijar plazos y liberar las barreras aun con error. No basar el resultado en pausas de duración arbitraria.
4. Forzar el caso A/B con misma clave después de que ambas búsquedas devuelvan ausencia. Retener el inserto ganador antes del commit, observar el bloqueo del competidor en la unicidad, liberar y verificar el error estructurado real de PrismaPg 7.10.0, rollback y relectura independiente. Comparar manifiestos de la perdedora, incluidos `updated_at` y variables. Otra violación única nunca activa el replay.
5. Inyectar fallos **solo en pruebas** tras la actualización de partida, tras el inserto y antes de confirmar la relectura. Verificar cero cambios, cero recibos huérfanos y posibilidad de reintentar. Contrastar una fila modificada e insertada, timestamps idénticos al milisegundo, recuperación estable aun con fechas coincidentes y ausencia de actualización durante el replay.
6. Simular pérdida de respuesta **posterior al commit** con un intermediario de prueba o cliente controlado. Reiniciar NestJS, repetir la clave y contrastar el mismo recibo. Probar la variante que nunca llegó al servidor y la que perdió frente a otra pestaña. Sin hooks de fallo en código de producción.
7. Dos cuentas controladas, dos partidas A/B por cuenta y sus grupos clásicos. Confirmar aislamiento en lecturas, escrituras, filtros por ID, recompensas, seed y progresión. Verificar que inmovilizar una partida no paraliza la otra ni el modo clásico. Los GET de detalle deben observar antes o después del commit un estado completo, nunca una mezcla de revisión, escena y crónica.

### 9.4. C2.3 · Angular y Chrome

- Pruebas unitarias del transporte, store, presentación, fases, deshabilitación por teclado, restauración de creación histórica y decisión congelada. Ejercitar respuestas fuera de orden, error tardío de K1 tras K2, doble clic, almacenamiento corrupto o inaccesible, `minVersion` en A v5 → B v0 → A, GET inferior al suelo y reintento acotado.
- Chrome real contra API compilada y PostgreSQL temporal. Cubrir las cuatro rutas hasta el checkpoint, retorno desde listado, recarga en v3 y v5, pestaña duplicada y tres pestañas simultáneas con A, B y clásico. Comprobar panel de una sola ficha, crónica, motivo accesible, opción oculta ausente del DOM y ausencia de progresión económica o de XP.
- Pérdida post-commit, GET adelantado, reintento de K1 con `200` y escenario alternativo con `409`. Comprobar también fallo del GET tras recibo válido, reinicio de API y regreso mediante Atrás. En BFCache registrar un `pageshow.persisted = true` real y distinguirlo de una recarga común. Si el entorno impide observarlo, documentar el impedimento y dejar esa evidencia pendiente.
- Verificar 320 × 568 y 1440 × 900, tamaños intermedios, foco, teclado, contraste, lector de estados y ausencia de desbordamiento horizontal. Capturar escenas, crónica, histórico, conflicto y checkpoint. Conservar evidencias privadas fuera del repositorio, sin claves de idempotencia, credenciales ni datos de conexión sensibles.
- Repetir `/party`, `/adventures`, `/combat` y salud mediante proxy y API directa cuando corresponda. Ninguna interacción de campaña debe consumir recursos del grupo clásico.

## 10. Criterios de aceptación y cierre

### Cierre técnico en `feat/narrative-graph`

- [ ] Catálogo C1 legible, edición nueva jugable, nueve nodos, once aristas, 42 ternas y doce recorridos verificados. Las cuatro historias terminan con dos entradas de crónica y cinco recibos cada una.
- [ ] El checkpoint conserva la partida activa, revisión 5, fechas de fin y desenlace nulos. Las fichas, recursos, oro, XP y grupos clásicos se mantienen intactos.
- [ ] Creación histórica recuperable, GET pasivos, proyección pública sin secretos, códigos y precedencia exactos. El recibo es estable con `200` y `no-store` antes y después del reinicio.
- [ ] Matriz PostgreSQL completa, nombre de índice y metadatos reales documentados, bloqueo observado, aislamiento probado y rollback sin filas parciales. Sin cambios en las cuatro migraciones previas.
- [ ] Quinta migración ensayada en limpio, restauración de C1 y copia con historial. Verificadas ambas proyecciones, cada fila previa de `1.0.0`, la referencia completa de ocho tablas y cero deriva. La base habitual permanece en C1 durante el trabajo de rama.
- [ ] Angular recupera K1/K2, respeta el suelo de versión por partida y descarta respuestas obsoletas. Evidencia de Chrome, BFCache, teclado, móvil, escritorio y regresión clásica.
- [ ] Instalación reproducible, compilación por capas, lint, formato, suites de motor/API/web y pruebas de PostgreSQL en verde, junto con verificación del diff y archivos nuevos. Registrar resultados reales por suite sin sumar dos veces las ejecuciones agregadas. Explicar cualquier cambio frente al baseline de 1.471.
- [ ] Documentación de contratos y procedimiento de migración manual revisados. Informe de cambios, límites, riesgos y evidencias. Ninguna cifra de pruebas o huella futura se considera conocida por adelantado.

### Cierre de despliegue tras la fusión

- [ ] Revisión de `main` identificada, respaldo nuevo restaurado y ensayo coincidente con el estado real justo antes de escribir. Autorización explícita de la quinta migración.
- [ ] Cinco migraciones, ocho tablas, cero deriva, estado histórico preservado y huella completa idéntica al ensayo. Verificaciones HTTP de solo lectura completadas con la API compilada.
- [ ] Comprobación final de huellas, retirada identificada de copias temporales y conservación del respaldo y de las evidencias. Registrar SHA publicado, fecha, recuentos por tabla, huellas 7C/C1/C2 y cualquier incidencia resuelta.

El punto de salida para C3 es una partida activa en `last-bell@1.1.0`, nodo `refuge-secured`, con la elección de esclusa, la decisión del refugio y sus cinco recibos preservados. La transición de edición y las consecuencias mecánicas necesitarán su propio contrato.
