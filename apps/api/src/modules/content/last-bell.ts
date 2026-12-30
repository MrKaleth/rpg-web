import type { NarrativeGraph } from '@rpg/engine';

// La crecida · last-bell@1.1.0. El orden de los fragmentos y opciones es editorial.
export const lastBellGraph: NarrativeGraph = {
  initialNodeId: 'flood',
  variables: [
    {
      id: 'sluice-choice',
      type: 'enum',
      values: ['UNDECIDED', 'RESCUE', 'ALARM'],
      initial: 'UNDECIDED',
    },
    { id: 'heard-report', type: 'boolean', initial: false },
  ],
  nodes: [
    {
      nodeId: 'flood',
      kind: 'SCENE',
      title: 'La crecida',
      tags: ['arrival'],
      fragments: [
        {
          text: 'El río se ha tragado el primer peldaño del puente. Desde la torre vacía llega una campanada. En la orilla, una niña se vuelve al oír su nombre.',
          when: [],
        },
        {
          text: 'El puente aguanta por los travesaños. Hay que pisar donde asoman los clavos.',
          when: [{ kind: 'CLASS_IS', classId: 'fighter' }],
        },
        {
          text: 'El toque se parece al de difuntos, salvo por el silencio donde debería sonar la segunda nota.',
          when: [{ kind: 'CLASS_IS', classId: 'cleric' }],
        },
        {
          text: 'El eco llega un instante antes que el tañido. Ninguna corriente de aire explica eso.',
          when: [{ kind: 'CLASS_IS', classId: 'wizard' }],
        },
      ],
      choices: [
        {
          choiceId: 'approach-sluice',
          label: 'Acercarse a la esclusa',
          targetNodeId: 'sluice',
          when: [],
          unavailable: { mode: 'HIDE' },
          effects: [],
          recap: 'La crecida obligó a acercarse a la esclusa.',
          showInRecap: false,
          tags: ['continue'],
        },
      ],
    },
    {
      nodeId: 'sluice',
      kind: 'SCENE',
      title: 'La esclusa',
      tags: ['dilemma'],
      fragments: [
        {
          text: 'La barquera cuelga de un cabo bajo la compuerta. A tres pasos está la cuerda de alarma del barrio bajo. El agua arrancará la pasarela en cuanto ceda el último clavo. Solo hay tiempo para tirar de una cuerda.',
          when: [],
        },
      ],
      choices: [
        {
          choiceId: 'rescue-ferrywoman',
          label: 'Tirar del cabo de la barquera',
          targetNodeId: 'current',
          when: [],
          unavailable: { mode: 'HIDE' },
          effects: [{ kind: 'SET', variableId: 'sluice-choice', value: 'RESCUE' }],
          recap: 'La barquera fue rescatada de la esclusa. El barrio quedó sin aviso.',
          showInRecap: true,
          tags: ['decision'],
        },
        {
          choiceId: 'sound-alarm',
          label: 'Tocar la alarma del barrio',
          targetNodeId: 'low-quarter',
          when: [],
          unavailable: { mode: 'HIDE' },
          effects: [{ kind: 'SET', variableId: 'sluice-choice', value: 'ALARM' }],
          recap:
            'La alarma de la esclusa permitió evacuar el barrio. Se perdió de vista a la barquera.',
          showInRecap: true,
          tags: ['decision'],
        },
      ],
    },
    {
      nodeId: 'current',
      kind: 'SCENE',
      title: 'A contracorriente',
      tags: ['aftermath'],
      fragments: [
        {
          text: 'La barquera cae de rodillas sobre los tablones. Cuando consigue respirar, pregunta si alguien ha avisado al barrio. La campana de la esclusa sigue quieta.',
          when: [],
        },
      ],
      choices: [
        {
          choiceId: 'escort-ferrywoman',
          label: 'Acompañar a la barquera al refugio',
          targetNodeId: 'refuge',
          when: [],
          unavailable: { mode: 'HIDE' },
          effects: [],
          recap: 'La barquera llegó al refugio de la capilla.',
          showInRecap: false,
          tags: ['continue'],
        },
      ],
    },
    {
      nodeId: 'low-quarter',
      kind: 'SCENE',
      title: 'El barrio bajo',
      tags: ['aftermath'],
      fragments: [
        {
          text: 'La alarma despierta las casas junto al río. Los vigías guían a las familias escaleras arriba. Al volver la vista hacia la pasarela, el cabo de la barquera ya no está.',
          when: [],
        },
      ],
      choices: [
        {
          choiceId: 'follow-neighbours',
          label: 'Seguir a las familias al refugio',
          targetNodeId: 'refuge',
          when: [],
          unavailable: { mode: 'HIDE' },
          effects: [],
          recap: 'Las familias del barrio alcanzaron la capilla.',
          showInRecap: false,
          tags: ['continue'],
        },
      ],
    },
    {
      nodeId: 'refuge',
      kind: 'SCENE',
      title: 'El refugio',
      tags: ['dilemma'],
      fragments: [
        {
          text: 'En la capilla han tendido mantas sobre los bancos. Antes de cerrar las puertas queda tiempo para escuchar un relato o ayudar en la enfermería.',
          when: [],
        },
        {
          text: 'La barquera espera junto al fuego. Los vigías siguen buscando vecinos en el barrio.',
          when: [{ kind: 'VARIABLE_IS', variableId: 'sluice-choice', value: 'RESCUE' }],
        },
        {
          text: 'Los vigías han llegado con el primer grupo de familias. Entre los recién llegados nadie reconoce a la barquera.',
          when: [{ kind: 'VARIABLE_IS', variableId: 'sluice-choice', value: 'ALARM' }],
        },
      ],
      choices: [
        {
          choiceId: 'hear-ferrywoman',
          label: 'Escuchar a la barquera',
          targetNodeId: 'testimony',
          when: [{ kind: 'VARIABLE_IS', variableId: 'sluice-choice', value: 'RESCUE' }],
          unavailable: { mode: 'HIDE' },
          effects: [{ kind: 'SET', variableId: 'heard-report', value: true }],
          recap: 'La barquera reveló un paso bajo la torre por el canal de desagüe.',
          showInRecap: true,
          tags: ['decision'],
        },
        {
          choiceId: 'hear-lookouts',
          label: 'Escuchar a los vigías',
          targetNodeId: 'lookouts',
          when: [{ kind: 'VARIABLE_IS', variableId: 'sluice-choice', value: 'ALARM' }],
          unavailable: { mode: 'BLOCK', reason: 'Los vigías siguen buscando vecinos en el barrio' },
          effects: [{ kind: 'SET', variableId: 'heard-report', value: true }],
          recap: 'Los vigías explicaron la ronda del portillo norte de la torre.',
          showInRecap: true,
          tags: ['decision'],
        },
        {
          choiceId: 'aid-wounded',
          label: 'Atender a los heridos',
          targetNodeId: 'infirmary',
          when: [],
          unavailable: { mode: 'HIDE' },
          effects: [],
          recap: 'Se atendió a los heridos del refugio mientras se guardaban los mapas.',
          showInRecap: true,
          tags: ['decision'],
        },
      ],
    },
    {
      nodeId: 'testimony',
      kind: 'SCENE',
      title: 'El testimonio',
      tags: ['aftermath'],
      fragments: [
        {
          text: 'La barquera dibuja con agua una curva bajo la torre. «Es el viejo canal de desagüe. A esta hora aún se puede pasar».',
          when: [],
        },
      ],
      choices: [
        {
          choiceId: 'secure-after-testimony',
          label: 'Asegurar la puerta',
          targetNodeId: 'refuge-secured',
          when: [],
          unavailable: { mode: 'HIDE' },
          effects: [],
          recap: 'La puerta del refugio quedó asegurada tras el relato de la barquera.',
          showInRecap: false,
          tags: ['continue'],
        },
      ],
    },
    {
      nodeId: 'lookouts',
      kind: 'SCENE',
      title: 'Los vigías',
      tags: ['aftermath'],
      fragments: [
        {
          text: 'Uno de los vigías extiende un plano sobre el altar. Dos luces recorren el acceso a la torre y se cruzan en el portillo norte a cada campanada.',
          when: [],
        },
      ],
      choices: [
        {
          choiceId: 'secure-after-watch',
          label: 'Asegurar la puerta',
          targetNodeId: 'refuge-secured',
          when: [],
          unavailable: { mode: 'HIDE' },
          effects: [],
          recap: 'La puerta del refugio quedó asegurada tras el informe de los vigías.',
          showInRecap: false,
          tags: ['continue'],
        },
      ],
    },
    {
      nodeId: 'infirmary',
      kind: 'SCENE',
      title: 'La enfermería',
      tags: ['aftermath'],
      fragments: [
        {
          text: 'Una mano sostiene la lámpara mientras otra aprieta el vendaje. Cuando la última camilla queda libre, ya han guardado los mapas.',
          when: [],
        },
      ],
      choices: [
        {
          choiceId: 'secure-after-aid',
          label: 'Asegurar la puerta',
          targetNodeId: 'refuge-secured',
          when: [],
          unavailable: { mode: 'HIDE' },
          effects: [],
          recap: 'La puerta del refugio quedó asegurada al terminar las curas.',
          showInRecap: false,
          tags: ['continue'],
        },
      ],
    },
    {
      nodeId: 'refuge-secured',
      kind: 'CHECKPOINT',
      title: 'Refugio asegurado',
      tags: ['checkpoint'],
      fragments: [
        {
          text: 'La tranca encaja. Afuera vuelve a sonar la torre. Esta vez, desde el fondo de la capilla, alguien contesta en voz baja.',
          when: [],
        },
        {
          text: 'La barquera está a salvo. Ha quedado señalado un paso bajo la torre, pero aún faltan familias del barrio.',
          when: [
            { kind: 'VARIABLE_IS', variableId: 'sluice-choice', value: 'RESCUE' },
            { kind: 'VARIABLE_IS', variableId: 'heard-report', value: true },
          ],
        },
        {
          text: 'La barquera está a salvo y la enfermería puede recibir a más vecinos. Sigue sin conocerse un paso hacia la torre.',
          when: [
            { kind: 'VARIABLE_IS', variableId: 'sluice-choice', value: 'RESCUE' },
            { kind: 'VARIABLE_IS', variableId: 'heard-report', value: false },
          ],
        },
        {
          text: 'Las familias avisadas duermen bajo techo. Se conoce la ronda del portillo norte. De la barquera no hay noticias.',
          when: [
            { kind: 'VARIABLE_IS', variableId: 'sluice-choice', value: 'ALARM' },
            { kind: 'VARIABLE_IS', variableId: 'heard-report', value: true },
          ],
        },
        {
          text: 'Los heridos del barrio han recibido ayuda. Nadie ha estudiado la ronda de la torre y sigue sin haber noticias de la barquera.',
          when: [
            { kind: 'VARIABLE_IS', variableId: 'sluice-choice', value: 'ALARM' },
            { kind: 'VARIABLE_IS', variableId: 'heard-report', value: false },
          ],
        },
      ],
      choices: [],
    },
  ],
};
