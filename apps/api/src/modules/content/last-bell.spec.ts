import { describe, expect, it } from 'vitest';
import {
  applyNarrativeChoice,
  createNarrativeState,
  projectNarrative,
  type NarrativePosition,
} from '@rpg/engine';
import { ContentService } from './content.service.js';

function pilot() {
  const { narrative } = new ContentService().savedCampaign('last-bell', '1.1.0');
  if (!narrative) throw new Error('Missing last-bell@1.1.0 graph');
  return narrative;
}

const graph = pilot();
const original = JSON.stringify(graph.definition);
const classes = ['fighter', 'cleric', 'wizard'] as const;
const openings = {
  fighter: 'El puente aguanta por los travesaños. Hay que pisar donde asoman los clavos.',
  cleric:
    'El toque se parece al de difuntos, salvo por el silencio donde debería sonar la segunda nota.',
  wizard: 'El eco llega un instante antes que el tañido. Ninguna corriente de aire explica eso.',
};

// Oráculo de lectura independiente de los fragmentos y condiciones del catálogo.
const scenes = {
  flood: [
    'La crecida',
    'arrival',
    'El río se ha tragado el primer peldaño del puente. Desde la torre vacía llega una campanada. En la orilla, una niña se vuelve al oír su nombre.',
  ],
  sluice: [
    'La esclusa',
    'dilemma',
    'La barquera cuelga de un cabo bajo la compuerta. A tres pasos está la cuerda de alarma del barrio bajo. El agua arrancará la pasarela en cuanto ceda el último clavo. Solo hay tiempo para tirar de una cuerda.',
  ],
  current: [
    'A contracorriente',
    'aftermath',
    'La barquera cae de rodillas sobre los tablones. Cuando consigue respirar, pregunta si alguien ha avisado al barrio. La campana de la esclusa sigue quieta.',
  ],
  'low-quarter': [
    'El barrio bajo',
    'aftermath',
    'La alarma despierta las casas junto al río. Los vigías guían a las familias escaleras arriba. Al volver la vista hacia la pasarela, el cabo de la barquera ya no está.',
  ],
  refuge: [
    'El refugio',
    'dilemma',
    'En la capilla han tendido mantas sobre los bancos. Antes de cerrar las puertas queda tiempo para escuchar un relato o ayudar en la enfermería.',
  ],
  testimony: [
    'El testimonio',
    'aftermath',
    'La barquera dibuja con agua una curva bajo la torre. «Es el viejo canal de desagüe. A esta hora aún se puede pasar».',
  ],
  lookouts: [
    'Los vigías',
    'aftermath',
    'Uno de los vigías extiende un plano sobre el altar. Dos luces recorren el acceso a la torre y se cruzan en el portillo norte a cada campanada.',
  ],
  infirmary: [
    'La enfermería',
    'aftermath',
    'Una mano sostiene la lámpara mientras otra aprieta el vendaje. Cuando la última camilla queda libre, ya han guardado los mapas.',
  ],
  'refuge-secured': [
    'Refugio asegurado',
    'checkpoint',
    'La tranca encaja. Afuera vuelve a sonar la torre. Esta vez, desde el fondo de la capilla, alguien contesta en voz baja.',
  ],
};

const recaps = {
  'approach-sluice': 'La crecida obligó a acercarse a la esclusa.',
  'rescue-ferrywoman': 'La barquera fue rescatada de la esclusa. El barrio quedó sin aviso.',
  'sound-alarm':
    'La alarma de la esclusa permitió evacuar el barrio. Se perdió de vista a la barquera.',
  'escort-ferrywoman': 'La barquera llegó al refugio de la capilla.',
  'follow-neighbours': 'Las familias del barrio alcanzaron la capilla.',
  'hear-ferrywoman': 'La barquera reveló un paso bajo la torre por el canal de desagüe.',
  'hear-lookouts': 'Los vigías explicaron la ronda del portillo norte de la torre.',
  'aid-wounded': 'Se atendió a los heridos del refugio mientras se guardaban los mapas.',
  'secure-after-testimony': 'La puerta del refugio quedó asegurada tras el relato de la barquera.',
  'secure-after-watch': 'La puerta del refugio quedó asegurada tras el informe de los vigías.',
  'secure-after-aid': 'La puerta del refugio quedó asegurada al terminar las curas.',
};

const stories = [
  {
    id: 'R1',
    route: 'RESCUE',
    heard: true,
    scene: 'testimony',
    second: 'hear-ferrywoman',
    last: 'secure-after-testimony',
    closing:
      'La barquera está a salvo. Ha quedado señalado un paso bajo la torre, pero aún faltan familias del barrio.',
  },
  {
    id: 'R2',
    route: 'RESCUE',
    heard: false,
    scene: 'infirmary',
    second: 'aid-wounded',
    last: 'secure-after-aid',
    closing:
      'La barquera está a salvo y la enfermería puede recibir a más vecinos. Sigue sin conocerse un paso hacia la torre.',
  },
  {
    id: 'A1',
    route: 'ALARM',
    heard: true,
    scene: 'lookouts',
    second: 'hear-lookouts',
    last: 'secure-after-watch',
    closing:
      'Las familias avisadas duermen bajo techo. Se conoce la ronda del portillo norte. De la barquera no hay noticias.',
  },
  {
    id: 'A2',
    route: 'ALARM',
    heard: false,
    scene: 'infirmary',
    second: 'aid-wounded',
    last: 'secure-after-aid',
    closing:
      'Los heridos del barrio han recibido ayuda. Nadie ha estudiado la ronda de la torre y sigue sin haber noticias de la barquera.',
  },
] as const;

const reason = 'Los vigías siguen buscando vecinos en el barrio';
function option(choiceId: keyof typeof recaps, label: string, blockedReason: string | null = null) {
  return { choiceId, label, enabled: blockedReason === null, blockedReason };
}

function options(rescue: boolean) {
  return {
    flood: [option('approach-sluice', 'Acercarse a la esclusa')],
    sluice: [
      option('rescue-ferrywoman', 'Tirar del cabo de la barquera'),
      option('sound-alarm', 'Tocar la alarma del barrio'),
    ],
    current: [option('escort-ferrywoman', 'Acompañar a la barquera al refugio')],
    'low-quarter': [option('follow-neighbours', 'Seguir a las familias al refugio')],
    refuge: [
      ...(rescue ? [option('hear-ferrywoman', 'Escuchar a la barquera')] : []),
      option('hear-lookouts', 'Escuchar a los vigías', rescue ? reason : null),
      option('aid-wounded', 'Atender a los heridos'),
    ],
    testimony: [option('secure-after-testimony', 'Asegurar la puerta')],
    lookouts: [option('secure-after-watch', 'Asegurar la puerta')],
    infirmary: [option('secure-after-aid', 'Asegurar la puerta')],
    'refuge-secured': [],
  };
}

describe.each(classes)('La crecida · %s', (classId) => {
  it.each(stories)('preserves $id across the refuge and checkpoint', (story) => {
    const rescue = story.route === 'RESCUE';
    const nodes = [
      'flood',
      'sluice',
      rescue ? 'current' : 'low-quarter',
      'refuge',
      story.scene,
      'refuge-secured',
    ] as const;
    const steps = [
      'approach-sluice',
      rescue ? 'rescue-ferrywoman' : 'sound-alarm',
      rescue ? 'escort-ferrywoman' : 'follow-neighbours',
      story.second,
      story.last,
    ] as const;
    const refuge = rescue
      ? 'La barquera espera junto al fuego. Los vigías siguen buscando vecinos en el barrio.'
      : 'Los vigías han llegado con el primer grupo de familias. Entre los recién llegados nadie reconoce a la barquera.';
    const expectedOptions = options(rescue);
    const visibleRevisions: number[] = [];
    let position = createNarrativeState(graph);
    for (const [index, currentNodeId] of nodes.entries()) {
      const variables = {
        'sluice-choice': index < 2 ? 'UNDECIDED' : story.route,
        'heard-report': index >= 4 && story.heard,
      };
      expect(position).toEqual({ currentNodeId, narrativeState: { schemaVersion: 1, variables } });
      const [title, tag, first] = scenes[currentNodeId];
      const kind = index === 5 ? 'CHECKPOINT' : 'SCENE';
      const paragraphs = [first];
      if (currentNodeId === 'refuge') paragraphs.push(refuge);
      if (currentNodeId === 'refuge-secured') paragraphs.push(story.closing);
      const passive = { currentNodeId, kind, title, paragraphs, choices: [] };
      expect(projectNarrative(graph, position, null)).toStrictEqual(passive);
      const active = projectNarrative(graph, position, classId);
      expect(active).toStrictEqual({
        ...passive,
        paragraphs: index === 0 ? [first, openings[classId]] : paragraphs,
        choices: expectedOptions[currentNodeId],
      });

      const node = graph.definition.nodes.find((entry) => entry.nodeId === currentNodeId);
      expect(node?.tags).toEqual([tag]);
      if (currentNodeId === 'refuge-secured') break;
      if (currentNodeId === 'refuge') {
        if (rescue) expect(active.choices[1].blockedReason).toBe(reason);
        const unavailable = rescue ? 'hear-lookouts' : 'hear-ferrywoman';
        const snapshot = structuredClone(position);
        expect(() => applyNarrativeChoice(graph, position, classId, unavailable)).toThrow(
          expect.objectContaining({ code: 'CHOICE_NOT_AVAILABLE' }),
        );
        expect(position).toEqual(snapshot);
      }

      const choiceId = steps[index];
      const choice = node?.choices.find((candidate) => candidate.choiceId === choiceId);
      expect(choice?.recap).toBe(recaps[choiceId]);
      expect(choice?.tags).toEqual([index === 1 || index === 3 ? 'decision' : 'continue']);
      if (choice?.showInRecap) visibleRevisions.push(index + 1);
      const result = applyNarrativeChoice(graph, position, classId, choiceId);
      expect(result.transition).toStrictEqual({
        fromNodeId: currentNodeId,
        choiceId,
        toNodeId: nodes[index + 1],
      });
      expect(position.narrativeState.variables).toEqual(variables);
      // Reanudar desde JSON también antes de entrar al cierre por la enfermería.
      position = JSON.parse(JSON.stringify(result.position));
    }
    expect(visibleRevisions).toEqual([2, 4]);
    expect(JSON.stringify(graph.definition)).toBe(original);
  });
});

it('keeps unconditional advances free of assignments and gates only the two reports', () => {
  const assignments = new Map<string, { variableId: string; value: string | boolean }>([
    ['rescue-ferrywoman', { variableId: 'sluice-choice', value: 'RESCUE' }],
    ['sound-alarm', { variableId: 'sluice-choice', value: 'ALARM' }],
    ['hear-ferrywoman', { variableId: 'heard-report', value: true }],
    ['hear-lookouts', { variableId: 'heard-report', value: true }],
  ]);
  for (const { choices } of graph.definition.nodes) {
    for (const { choiceId, when, unavailable, effects } of choices) {
      const assignment = assignments.get(choiceId);
      expect(effects).toEqual(assignment ? [{ kind: 'SET', ...assignment }] : []);
      const report = choiceId === 'hear-ferrywoman' || choiceId === 'hear-lookouts';
      const value = choiceId === 'hear-ferrywoman' ? 'RESCUE' : 'ALARM';
      expect(when).toEqual(
        report ? [{ kind: 'VARIABLE_IS', variableId: 'sluice-choice', value }] : [],
      );
      expect(unavailable).toEqual(
        choiceId === 'hear-lookouts' ? { mode: 'BLOCK', reason } : { mode: 'HIDE' },
      );
    }
  }
});

it('counts every enabled path independently of static state deduplication', () => {
  const { nodes } = graph.definition;
  expect(nodes).toHaveLength(9);
  expect(nodes.filter((n) => n.kind === 'SCENE')).toHaveLength(8);
  expect(nodes.flatMap((n) => n.choices)).toHaveLength(11);
  expect(graph.reachableCount).toBe(42);
  const edges = new Set<string>();
  for (const classId of classes) {
    const visited = new Set<string>();
    let paths = 0;
    function walk(position: NarrativePosition, depth: number) {
      const {
        currentNodeId,
        narrativeState: { variables },
      } = position;
      visited.add(
        JSON.stringify([currentNodeId, variables['sluice-choice'], variables['heard-report']]),
      );
      const scene = projectNarrative(graph, position, classId);
      if (scene.kind === 'CHECKPOINT') {
        expect(currentNodeId).toBe('refuge-secured');
        expect(depth).toBe(5);
        paths++;
        return;
      }
      for (const { choiceId, enabled } of scene.choices) {
        if (!enabled) continue;
        const result = applyNarrativeChoice(graph, position, classId, choiceId);
        edges.add(choiceId);
        walk(result.position, depth + 1);
      }
    }
    walk(createNarrativeState(graph), 0);
    expect(paths).toBe(4);
    expect(visited.size).toBe(14);
  }
  expect(edges).toEqual(new Set(Object.keys(recaps)));
  expect(graph.reachableCount).toBe(42);
});

it('rejects a report already heard on arrival at refuge, even for passive reading', () => {
  const inconsistent: NarrativePosition = {
    currentNodeId: 'refuge',
    narrativeState: {
      schemaVersion: 1,
      variables: { 'sluice-choice': 'RESCUE', 'heard-report': true },
    },
  };
  expect(() => projectNarrative(graph, inconsistent, null)).toThrow(
    expect.objectContaining({ code: 'NARRATIVE_STATE_INCONSISTENT' }),
  );
});
