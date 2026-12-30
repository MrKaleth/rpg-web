# Interfaz narrativa de campañas en C2.3

En **Campañas**, abre una partida guardada o crea una con nombre y clase. Cada elección se guarda en el servidor. Si aparece «Queda una decisión por confirmar», [recupera la solicitud](#recuperar-una-decisión) antes de elegir de nuevo. Puedes volver al listado sin perder el seguimiento en esa pestaña.

El piloto de _La última campanada_ llega hasta el refugio. El [diseño narrativo](narrative-graph.md) define las historias y la [guía de persistencia](narrative-persistence.md) describe la transacción y los recibos. Antes de conectar la API a una base que conserva el esquema C1, consulta el [procedimiento de despliegue de C2](c2-deployment.md).

## Rutas y ámbito de los componentes

La funcionalidad reside en [`apps/web/src/app/features/campaigns`](../apps/web/src/app/features/campaigns). Cada página declara su propio store en `providers`. Angular destruye las suscripciones con la página y puede reutilizar la instancia de detalle al cambiar el parámetro de ruta.

| Ruta                        | Página y store                                   | Responsabilidad                                                                                                                                                                     |
| --------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/campaigns`                | `CampaignsPage` y `CampaignsStore`               | Cargar en paralelo catálogo y partidas. Mantener el orden recibido y distinguir las partidas por protagonista, campaña, fecha y referencia breve. «Abrir partida» lleva al detalle. |
| `/campaigns/new`            | `CampaignCreationPage` y `CampaignCreationStore` | Normalizar el nombre, presentar las plantillas del catálogo, guardar la solicitud de creación y abrir la partida confirmada.                                                        |
| `/campaigns/:campaignRunId` | `CampaignDetailPage` y `CampaignDetailStore`     | Resolver la partida indicada en la URL, consultar el detalle, enviar decisiones y recuperar solicitudes.                                                                            |

En la página de detalle, `CampaignChoices` vincula cada gesto con una opción de la vista. `CampaignRecovery` gestiona el panel de recuperación y la confirmación de descarte. Ambos acceden al store de la página. `CampaignHero` recibe la ficha y reutiliza `CharacterCard`.

## Transporte y fuente de verdad

[`CampaignApiService`](../apps/web/src/app/features/campaigns/data-access/campaign-api.service.ts) tiene ámbito de aplicación. Usa `HttpClient` y comparte cada operación mediante `once`. Las lecturas solicitan `cache: 'no-store'`. Cada GET dispone de 15 segundos para recibir la primera respuesta completa. RxJS cancela la suscripción al vencer el plazo. Los POST tienen el mismo límite en el transporte y requieren una acción del jugador.

| Petición                                | Respuesta esperada                                                                                                                             |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/campaigns`                    | `200` y array de campañas con sus clases.                                                                                                      |
| `GET /api/campaign-runs`                | `200` y array de resúmenes. El listado evita solicitar un detalle por fila y desconoce la escena y el progreso narrativo.                      |
| `POST /api/campaign-runs`               | `201` al crear o `200` al recuperar una creación. El cuerpo contiene solo `campaignRunId` y `Location` debe coincidir con la ruta del recurso. |
| `GET /api/campaign-runs/:id`            | `200` y detalle completo del ID solicitado.                                                                                                    |
| `POST /api/campaign-runs/:id/decisions` | `200` y recibo de la decisión, también al recuperar una ya confirmada.                                                                         |

Los [modelos HTTP](../apps/web/src/app/features/campaigns/models/campaign.model.ts) son propios de Angular. [`campaign-response.ts`](../apps/web/src/app/features/campaigns/data-access/campaign-response.ts) comprueba las propiedades exactas, UUID canónicos, enteros, fechas UTC con milisegundos, nulabilidad e identidad. Una respuesta incoherente produce `CampaignContractError` y bloquea el avance.

PostgreSQL conserva la partida. NestJS y el motor resuelven el contenido, las condiciones y las consecuencias. La única fuente de la escena en Angular es el último detalle aceptado. El store usa señales `computed` para obtener los textos, opciones, crónica, protagonista, permisos y avisos. Un recibo confirma una operación y establece una revisión mínima. Para saber qué mostrar, Angular vuelve a consultar el detalle.

### Crear y recuperar una partida

El formulario toma la primera campaña del catálogo, hoy `last-bell@1.1.0`, y sus plantillas de Guerrero, Clérigo y Mago. La creación conserva la política de [C1](campaign-runs.md) y su propia entrada `rpg.pending-campaign-creation`. Si el almacenamiento falla, avisa de que la recarga podría impedir recuperar la creación.

Una solicitud restaurada de `1.0.0` conserva su clave, edición y protagonista aunque llegue el catálogo nuevo. **Reintentar solicitud pendiente** recupera la misma partida histórica si ya se creó. Si nunca se confirmó, el servidor devuelve `409 CAMPAIGN_CONTENT_CHANGED` y se actualiza el catálogo. **Descartar y empezar una nueva** permite otra creación deliberada, incluso con los mismos datos. Tras la confirmación, `replaceUrl: true` sustituye el formulario por el detalle. Si su carga falla, se reintenta solo la lectura.

Si el catálogo o el reintento de creación devuelven `DEV_ACCESS_DISABLED` o `DEV_USER_NOT_FOUND`, se ocultan el formulario y los datos de la solicitud. Una denegación durante el reintento deja pendiente la creación original. Al recuperar el acceso mediante el catálogo se consulta de nuevo la intención de esta pestaña.

## Estado de la partida

El [store de detalle](../apps/web/src/app/features/campaigns/state/campaign-detail.store.ts) distingue nueve fases. El rombo del diagrama representa la clasificación de una lectura aceptada. El panel de recuperación depende además del registro local y del resultado conocido de la solicitud.

```mermaid
flowchart TD
    loading -->|GET válido| V{Detalle e intención}
    loading -->|Fallo| error
    V -->|Recuperación pendiente| uncertain
    V -->|Edición histórica| historical
    V -->|Narrativa inactiva| inactive
    V -->|Tramo completo| checkpoint
    V -->|Escena activa| ready
    ready -->|Elegir| submitting
    submitting -->|Recibo o conflicto| syncing
    submitting -->|Resultado desconocido| uncertain
    submitting -->|Fallo local o rechazo bloqueante| error
    uncertain -->|Reintento explícito de K1| submitting
    uncertain -->|Actualizar o retirar seguimiento| syncing
    syncing -->|GET válido| V
    syncing -->|Fallo| error
    error -->|Reintentar lectura con detalle previo| syncing
    error -->|Reintentar lectura sin detalle| loading
```

Durante `loading` se espera el primer detalle. En `submitting` se reserva o verifica la intención y se espera el POST. En `syncing` puede seguir visible la escena anterior de esa misma partida, con las decisiones bloqueadas. En `error` las acciones disponibles dependen del fallo. En `uncertain` la recuperación tiene prioridad incluso si el detalle ya muestra el checkpoint.

Si el almacenamiento está disponible y no hay solicitudes pendientes, el store aplica las siguientes reglas por orden de prioridad.

1. La fase **`historical`** corresponde a `last-bell@1.0.0` con `narrative: null`, incluso con `status: ACTIVE`. Se ofrece la ficha en modo de lectura y el enlace «Crear una partida nueva». El enlace abre el formulario sin copiar ni convertir la partida.
2. La fase **`inactive`** corresponde a una partida narrativa en `SUCCESSION_PENDING` o `ENDED`, con cero opciones. Si falta el protagonista se indica en la página.
3. La fase **`checkpoint`** se aplica si la partida está activa y `narrative.kind` vale `CHECKPOINT`. Se muestran los párrafos y la consecuencia recibidos, la crónica abierta y cero opciones. El aviso «Fin del tramo disponible. Tu partida seguirá guardada en el refugio» corresponde solo a `last-bell@1.1.0`. Para otras ediciones compatibles hay un aviso genérico.
4. La fase **`ready`** exige una `SCENE` activa con al menos una opción habilitada. El store exige una revisión apta para envío y un protagonista vigente en el puesto 0 con ordinal de campaña.

El campo `narrative` siempre es obligatorio. Cuando contiene un objeto, la página interpola su título y párrafos como texto y mantiene el orden de las opciones. Rechaza opciones duplicadas, habilitadas con motivo de bloqueo o bloqueadas sin motivo público. Solo se representan las opciones presentes. La crónica usa `versionAfter` como identidad y muestra únicamente el texto. Las revisiones visibles crecen estrictamente entre 1 y la revisión actual y pueden tener saltos.

La ficha se resuelve por `currentProtagonistId` dentro de `party.characters`. Presenta los PG máximos y límites de recursos conocidos. Los saldos actuales no se deducen de esos límites. La partida es independiente de `/api/party`.

## Enviar una decisión

1. El store comprueba la generación de página, la partida, la revisión de la vista y la opción habilitada. Exige `ready`, sin envío ni recuperación en curso. Cambia a `submitting` de forma síncrona e invalida las lecturas anteriores.
2. [`pending-decision.ts`](../apps/web/src/app/features/campaigns/state/pending-decision.ts) comprueba que la entrada de `sessionStorage` está libre, genera una clave **K1** con `crypto.randomUUID()`, congela una copia de la intención y vuelve a comprobar la entrada. Solo permite enviar tras escribir, releer y verificar la intención completa.
3. El POST lleva una única cabecera `Idempotency-Key` con K1 y exclusivamente el objeto `payload` como cuerpo. El servidor resuelve la identidad del jugador y la transición.
4. Angular exige exactamente `decisionId`, `campaignRunId`, `choiceId`, `versionBefore`, `versionAfter` y `committedAt` en el recibo. Comprueba los UUID, la partida, la opción, la fecha y el incremento de una unidad desde la revisión enviada. La clave se asocia mediante el intento de transporte local.
5. Con un recibo válido, el store eleva el suelo de revisión, intenta retirar solo la intención coincidente y solicita un GET. Si la lectura falla y la limpieza se completó, **Volver a cargar la escena** ejecuta únicamente GET. La elección ya se guardó.

### Registro por partida y pestaña

La entrada `rpg.pending-campaign-decision:<campaignRunId>` usa el UUID de ruta en minúsculas. Su JSON tiene exactamente estos campos.

| Campo           | Valor admitido                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `formatVersion` | Número `1`.                                                                                                                                      |
| `campaignRunId` | UUID canónico de la partida de la URL.                                                                                                           |
| `requestKey`    | UUID de la intención.                                                                                                                            |
| `payload`       | Objeto de dos campos. `expectedVersion` es un entero de 0 a 2.147.483.646 y `choiceId` un identificador editorial válido de hasta 64 caracteres. |

En `sessionStorage` solo se guarda la intención. La API proporciona la partida, ficha, crónica y recibos. La comparación de una intención válida usa sus valores y admite distinto orden de las propiedades JSON.

- Un **registro ilegible o ajeno** bloquea el envío. Esto incluye JSON mal formado, versiones desconocidas, UUID incorrectos y campos adicionales. El jugador puede descartarlo con confirmación. Se compara el texto completo antes de eliminarlo.
- Una **reserva fallida** impide el POST. Puede deberse al acceso denegado, la cuota agotada, un generador inválido o una relectura fallida. Corrige el acceso y selecciona **Actualizar partida** para consultar el almacenamiento y el servidor. Una escritura que sí llegó a guardarse puede reaparecer como pendiente.
- Si el registro **ya no está** o se verifica su retirada, termina el seguimiento local de K1. Si aparece **otra intención**, incluso con el mismo cuerpo y otra clave, se conserva y se evalúa inmediatamente como pendiente. El recibo de K1 mantiene el suelo de revisión de la partida. K2 requiere su propia resolución.
- Si **la misma K1 sigue presente** después de intentar retirarla, el store conserva su resultado en memoria, permite leer y bloquea nuevas decisiones. **Reintentar limpieza** comprueba la entrada y verifica su desaparición. Tras F5 puede reaparecer la solicitud resuelta y se puede recuperar por su misma clave.
- Si **la comprobación resulta imposible**, se bloquea el envío hasta que una actualización pueda verificar la entrada. Si sigue siendo K1 y se conoce su resultado en memoria, solo procede la limpieza. También se relee el registro si la retirada lanza una excepción.

## Recuperar una decisión

**Un GET adelantado no identifica la solicitud ganadora.** Si K1 salió desde v3 y la lectura devuelve v4, pudo ganar otra pestaña. La interfaz mantiene K1 y bloquea decisiones nuevas. El panel ofrece tres acciones distintas.

- **Reintentar la decisión pendiente** verifica K1 almacenada y envía la misma clave, revisión y opción, aunque esa opción ya no aparezca. El servidor puede devolver el recibo original, ejecutar la solicitud por primera vez si sigue siendo válida o rechazarla.
- **Actualizar partida** obtiene el detalle mediante GET y mantiene K1.
- **Descartar el seguimiento y actualizar** solicita confirmación en la página. **Seguir pendiente** o Escape cancelan el descarte. **Descartar y actualizar** retira solo la entrada coincidente y solicita un GET. La operación original aún podría confirmarse en el servidor. Solo otra elección deliberada desde una escena habilitada genera **K2**.

Este ejemplo muestra una respuesta perdida después del commit. F5 y el reinicio de la API dejan intacto el recibo en PostgreSQL.

```mermaid
sequenceDiagram
    actor J as Jugador
    participant W as Angular
    participant S as sessionStorage
    participant A as API
    participant P as PostgreSQL
    J->>W: Elegir en v3
    W->>S: Guardar y verificar K1 con v3 y opción
    W->>A: POST con K1
    A->>P: Confirmar v4 y recibo en una transacción
    P-->>A: Commit
    A--xW: Respuesta perdida
    J->>W: F5 tras reiniciar la API
    W->>S: Recuperar K1
    W->>A: GET de la partida
    A-->>W: Detalle v4
    Note over W,S: K1 sigue pendiente
    J->>W: Reintentar la decisión pendiente
    W->>S: Comprobar K1
    W->>A: POST con la misma K1 y el cuerpo de v3
    A->>P: Consultar operación confirmada
    P-->>A: Recibo original
    A-->>W: 200 con recibo de v3 a v4
    W->>S: Verificar y retirar K1
    W->>A: GET de la partida
    A-->>W: Detalle vigente
```

Entrar en una ruta, recuperar la conexión, recibir un detalle o restaurar una pestaña solo permiten reanudar el seguimiento. Los POST requieren intervención del jugador. Cerrar la pestaña puede perder el seguimiento local.

## Revisiones, navegación y carreras

Cada GET lleva su propia identidad, generación e ID de partida. `switchMap` cancela la lectura anterior y el store acepta solo la última del contexto vigente. Un ID ajeno produce un error de contrato. El suelo `minVersion` es el máximo entre el último detalle aceptado y las revisiones confirmadas por recibos. Ante una lectura inferior se conserva el último detalle válido y se intenta **un único GET adicional**. Si vuelve a ser inferior, aparece un error recuperable mediante lectura manual. Si una de las lecturas agota el plazo, el ciclo termina sin sondeo. Se conservan el suelo de revisión y cualquier resultado conocido.

Cada suscripción de envío tiene identidad propia, incluso dos intentos con K1. Al recibir una respuesta o error se cotejan intento activo, generación, partida e intención completa. Antes de retirar el registro se relee el almacenamiento. Esto impide que una respuesta tardía de K1 borre K2. Cancelar la suscripción deja abierta la posibilidad de que el servidor complete la operación.

| Situación                                                         | Efecto                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navegación Angular A v5 → B v0 → A                                | `paramMap` normaliza el UUID e ignora repeticiones consecutivas. Cada cambio real incrementa la generación, retira el detalle, reinicia el suelo a 0 y recupera solo la entrada de destino. B admite v0 y la segunda A descarta respuestas de la primera. |
| F5 o nueva instancia                                              | Se reconstruye el store a partir de la URL, la intención de esta pestaña y un GET.                                                                                                                                                                        |
| Restauración desde la caché de navegación del navegador (BFCache) | `pageshow.persisted === true` invalida operaciones anteriores, conserva el suelo de la misma partida, relee la entrada y solicita un detalle fresco. La página ignora el evento inicial ordinario para evitar una segunda carga.                          |
| Pestañas simultáneas                                              | Una pestaña duplicada puede recibir una copia inicial de K1. Cada pestaña sigue su propia entrada y el servidor arbitra mediante versión e idempotencia.                                                                                                  |
| Recibo antiguo sobre v5                                           | El recibo v3 → v4 resuelve K1. El suelo se mantiene en v5 y la lectura posterior conserva el checkpoint o una revisión superior.                                                                                                                          |

## Errores HTTP

[`campaign-read-error.ts`](../apps/web/src/app/features/campaigns/state/campaign-read-error.ts) reconoce la combinación de estado HTTP, código público conocido y cuerpo exacto `{ code, message }` con mensaje no vacío. El código también debe corresponder a la operación. Por ejemplo, `CAMPAIGN_NOT_FOUND` se aplica a la creación y `CAMPAIGN_RUN_NOT_FOUND` al detalle y a la decisión. Un error ajeno a la operación deja incierta la escritura o permite repetir la lectura. La interfaz presenta mensajes propios.

En decisiones, un rechazo contractual **400, 403 o 404 en el primer envío** permite retirar la intención coincidente. Si llega **durante un reintento tras un resultado incierto**, se conserva K1 porque sigue sin conocerse el resultado original. Los fallos de acceso o propiedad retiran los datos afectados. Se permite abandonar el seguimiento local si aún coincide la K1 reintentada. Una sustituta queda aislada hasta validar el acceso a la partida.

| HTTP | Código                        | Actuación                                                                              |
| ---- | ----------------------------- | -------------------------------------------------------------------------------------- |
| 400  | `INVALID_IDEMPOTENCY_KEY`     | Bloquear el envío y evitar generar una clave automáticamente.                          |
| 400  | `INVALID_CAMPAIGN_RUN_ID`     | Mostrar enlace inválido. El UUID incorrecto en la URL impide incluso el GET.           |
| 400  | `INVALID_REQUEST`             | Indicar solicitud inválida y revisar los datos.                                        |
| 403  | `DEV_ACCESS_DISABLED`         | Retirar el detalle y avisar de la restricción de desarrollo.                           |
| 404  | `DEV_USER_NOT_FOUND`          | Avisar de la ausencia de la cuenta de desarrollo.                                      |
| 404  | `CAMPAIGN_RUN_NOT_FOUND`      | Tratar igual una partida ajena o ausente. Volver a campañas.                           |
| 404  | `CAMPAIGN_NOT_FOUND`          | Actualizar el catálogo durante la creación.                                            |
| 409  | `IDEMPOTENCY_KEY_REUSED`      | Retirar la asociación rechazada y releer la partida o el catálogo según la operación.  |
| 409  | `CAMPAIGN_CONTENT_CHANGED`    | Actualizar el catálogo y exigir una nueva confirmación de creación.                    |
| 409  | `NARRATIVE_NOT_AVAILABLE`     | Consultar el detalle y mostrar la vista que corresponda.                               |
| 409  | `CAMPAIGN_VERSION_CONFLICT`   | Avisar de que otra solicitud avanzó la partida y sincronizar.                          |
| 409  | `CAMPAIGN_NOT_ACTIVE`         | Releer el estado y presentar la vista pasiva.                                          |
| 422  | `CLASS_NOT_AVAILABLE`         | Recargar el catálogo y revisar la clase elegida.                                       |
| 422  | `CHOICE_NOT_AVAILABLE`        | Releer las opciones públicas sin inferir condiciones.                                  |
| 500  | `CAMPAIGN_STATE_INCONSISTENT` | Bloquear el avance, conservar la intención y permitir lectura manual para diagnóstico. |
| 503  | `DATABASE_UNAVAILABLE`        | Permitir reintentar la lectura o conservar la intención hasta recuperar el servicio.   |

Los conflictos concluyentes de decisión y `CHOICE_NOT_AVAILABLE` retiran solo la intención rechazada y pasan por `syncing`. La interfaz anuncia la actualización de la escena únicamente cuando la lectura la devuelve jugable. Ante caída de red, espera agotada, 408, error del proxy, otros 5xx o un recibo ilegible o contradictorio, la intención sigue disponible. El fallo de lectura posterior a un recibo válido mantiene la confirmación.

## Lectura, teclado y pantallas pequeñas

El detalle da prioridad al título y la prosa. A continuación aparecen la recuperación, las opciones y la crónica cuando proceda. Una región estable `role="status"` con `aria-live="polite"` anuncia estados breves. Los errores urgentes usan `role="alert"`. El contenido narrativo queda fuera de la región viva.

El panel deriva su mensaje de la fase, la intención vigente y el resultado del reintento. Durante el POST anuncia la comprobación. Mientras espera el GET distingue entre una lectura con K1 incierta, una elección guardada y cada motivo de rechazo. Un fallo de almacenamiento tiene prioridad. El botón conserva el foco y queda inactivo mediante `aria-disabled` y guardas de activación.

- Tab y Mayús+Tab recorren los controles nativos. Enter y Espacio activan los botones. Las opciones bloqueadas siguen accesibles mediante teclado con `aria-disabled`, un candado y el motivo asociado por `aria-describedby`. El manejador y el store comprueban que se puede elegir.
- La pulsación se relaciona con la acción de la vista original. El clic nativo ejecuta la activación. Se filtran pulsaciones repetidas de teclado y series de clics de ratón en `mousedown` y `click`, manteniendo el clic directo de las tecnologías de asistencia.
- Durante el envío y la sincronización se conserva el botón y su rótulo. Tras una acción, `afterRenderEffect` enfoca el título si cambió el nodo y el jugador no movió el foco. Si desaparece el control enfocado sin pasar a un nuevo título, el foco va al mensaje de error, al aviso de conflicto o a la región de estado. Las lecturas pasivas evitan mover el foco al título.
- Al abrir la confirmación de descarte, el foco va a **Seguir pendiente**. Escape lo devuelve al botón de descarte.
- La crónica usa `details`, se omite si está vacía y comienza plegada durante el juego y abierta en el checkpoint. La única ficha ocupa la columna lateral en escritorio. Hasta `55rem` la composición pasa a una columna y la ficha comienza plegada, con nombre y clase visibles. La apertura manual prevalece al redimensionar.
- El ancho máximo del conjunto es `71rem` y el de la historia `41rem`. La prosa usa de 17 a 19 px con tamaño raíz de 16 px. Los botones de elección crecen con el texto desde `3.5rem` y la recuperación ocupa todo el ancho hasta `40rem`. El avance carece de animaciones obligatorias.

## Recorridos de prueba

Desde la raíz, `npm test -w @rpg/web` ejecuta la suite Angular. Los casos de transporte, almacenamiento, stores y páginas se encuentran junto a su implementación. Para probar de extremo a extremo usa Chrome en un origen local seguro con `crypto.randomUUID()`, Angular con proxy y la API compilada sobre una **base temporal de pruebas identificada y migrada a C2**. Mantén separada la copia destinada a verificar la preservación.

### Doce partidas

Crea una partida independiente por cada combinación de Guerrero, Clérigo y Mago con las cuatro historias. Comprueba en `flood` v0 el párrafo de clase, avanza a la esclusa y comprueba la consecuencia elegida. En `refuge` v3, la ruta de rescate ofrece barquera, vigías bloqueados y heridos, en ese orden. El motivo literal es «Los vigías siguen buscando vecinos en el barrio». Tras la alarma solo aparecen vigías y heridos.

| Historia | Esclusa       | Refugio                | Escena v4     | Consecuencia en v5                  |
| -------- | ------------- | ---------------------- | ------------- | ----------------------------------- |
| R1       | Rescatar      | Escuchar a la barquera | El testimonio | Paso bajo la torre.                 |
| R2       | Rescatar      | Atender a los heridos  | La enfermería | Más capacidad para recibir vecinos. |
| A1       | Dar la alarma | Escuchar a los vigías  | Los vigías    | Ronda del portillo conocida.        |
| A2       | Dar la alarma | Atender a los heridos  | La enfermería | Heridos del barrio atendidos.       |

Contrasta la interfaz, el tráfico y los datos de la temporal. Deben persistir cinco recibos, dos entradas de crónica de v2 y v4, estado `ACTIVE`, `outcome` y `endedAt` nulos y cero opciones tras F5. Compara especialmente R2 y A2, que comparten escena en v4 pero conservan crónicas y consecuencias distintas. Verifica que las elecciones dejan intactos XP, nivel, capacidades, oro, recursos y actividad clásica.

### Recuperación y navegación

| Caso | Cómo reproducirlo en la temporal                                                                 | Resultado esperado                                                                     |
| ---- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| A    | Perder la respuesta tras verificar el commit de K1 en v4. Reiniciar la API y pulsar F5.          | GET v4. El reintento explícito devuelve el recibo original. Solo hay una fila para K1. |
| B    | Interceptar K1 antes de llegar al servidor en v3.                                                | v3 intacta. El reintento aplica por primera vez la elección y devuelve v4.             |
| C    | Dejar ganar a K2 desde otra pestaña, con la misma opción y luego con otra en un ensayo separado. | GET v4 conserva K1. Reintentar K1 da 409, seguido de GET. Solo K2 tiene recibo.        |
| D    | Perder la respuesta de K1 y avanzar hasta v5 en otra pestaña.                                    | El checkpoint permite recuperar K1 sin retroceder ni crear una sexta decisión.         |

Comprueba también la limpieza fallida, el descarte y su cancelación, el GET fallido tras recibo válido y la diferencia entre rechazo inicial y replay. Prueba doble clic rápido, Enter mantenido, vuelta desde el listado, A → B → A y restauración desde otro documento con `pageshow.persisted` real. Inspecciona `document.activeElement` antes, durante y después del envío, el árbol de accesibilidad y la distribución desde 320 hasta 1440 px, alrededor de `55rem`, con zoom al 200 % y movimiento reducido.

## Límite del piloto y continuidad en C3

El checkpoint `refuge-secured` conserva la partida activa. El piloto termina ahí sin conceder una recompensa ni iniciar combate. Las cinco revisiones describen estos recorridos y carecen de significado universal como porcentaje de progreso. C3 deberá definir cómo comprobar la revisión y trasladar las variables de `last-bell@1.1.0` a la edición siguiente. Publicar otro catálogo o abrir una partida histórica deja intacta la edición guardada.
