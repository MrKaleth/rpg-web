import { expect, it } from 'vitest';
import {
  applyNarrativeChoice,
  createNarrativeState,
  narrativeStateSchema,
  projectNarrative,
  validateNarrativeGraph,
  type NarrativeClassId,
  type NarrativeGraph,
  type NarrativePosition,
} from '../src/index.js';
import { checkpoint, choice, scene } from './fixtures/narrative.js';
import { deepFreeze } from './helpers/combat.js';

const classes = ['fighter', 'wizard'] as const;
const wizard = { kind: 'CLASS_IS', classId: 'wizard' } as const;
const sea = { kind: 'VARIABLE_IS', variableId: 'route', value: 'SEA' } as const;
const lit = { kind: 'VARIABLE_IS', variableId: 'lit', value: true } as const;
const harbour = scene(
  'harbour',
  choice('walk', 'bank', {
    label: 'Cruzar el puente',
    when: [{ kind: 'CLASS_IS', classId: 'fighter' }],
    effects: [{ kind: 'SET', variableId: 'route', value: 'LAND' }],
  }),
  choice('sail', 'bank', {
    label: 'Navegar',
    when: [wizard],
    effects: [
      { kind: 'SET', variableId: 'route', value: 'SEA' },
      { kind: 'SET', variableId: 'lit', value: true },
    ],
    unavailable: { mode: 'BLOCK', reason: 'El faro está apagado' },
  }),
);
const bank = scene(
  'bank',
  choice('signal', 'end', { when: [sea, lit, wizard], tags: ['magic'], showInRecap: true }),
  choice('rest'),
);
bank.fragments.push(
  { text: 'El faro está encendido.', when: [lit] },
  { text: 'La luz reconoce tu hechizo.', when: [sea, wizard] },
  { text: 'El río se calma.', when: [] },
);
const raw: NarrativeGraph = deepFreeze({
  initialNodeId: 'harbour',
  variables: [
    { type: 'enum', id: 'route', initial: 'NONE', values: ['NONE', 'LAND', 'SEA'] },
    { type: 'boolean', id: 'lit', initial: false },
  ],
  nodes: [harbour, bank, checkpoint()],
});
const graph = validateNarrativeGraph(raw, classes);
const start = deepFreeze(createNarrativeState(graph));
const sail = deepFreeze(applyNarrativeChoice(graph, start, 'wizard', 'sail').position);
const inconsistent = expect.objectContaining({ code: 'NARRATIVE_STATE_INCONSISTENT' });
const context = expect.objectContaining({ code: 'INVALID_NARRATIVE_CONTEXT' });

it('detaches the validated definition from authoring inputs and freezes every level', () => {
  const draft = structuredClone(raw);
  const allowed = [...classes];
  const compiled = validateNarrativeGraph(draft, allowed);
  draft.nodes[0].choices[0].effects[0].value = 'SEA';
  draft.nodes[0].fragments.length = 0;
  draft.variables[0].initial = 'LAND';
  allowed.pop();
  expect(compiled.definition).toStrictEqual(raw);
  expect(compiled.classes).toStrictEqual(classes);
  expect(Object.isFrozen(compiled)).toBe(true);
  expect(Object.isFrozen(compiled.classes)).toBe(true);
  expect(Object.isFrozen(compiled.definition.nodes[0].choices[0].effects[0])).toBe(true);
  expect(createNarrativeState(compiled)).toStrictEqual(start);
});

it('creates independent pairs with no reachability indexes or implicit effects', () => {
  const first = createNarrativeState(graph);
  const second = createNarrativeState(graph);
  expect(second).toStrictEqual({
    currentNodeId: 'harbour',
    narrativeState: { schemaVersion: 1, variables: { route: 'NONE', lit: false } },
  });
  first.narrativeState.variables['lit'] = true;
  first.currentNodeId = 'bank';
  expect(second).toStrictEqual(start);
});

it('projects only visible fields in order and returns independent output on each read', () => {
  const projected = projectNarrative(graph, start, 'fighter');
  const expected = {
    currentNodeId: 'harbour',
    kind: 'SCENE',
    title: 'El puente',
    paragraphs: ['Amanece.'],
    choices: [
      { choiceId: 'walk', label: 'Cruzar el puente', enabled: true, blockedReason: null },
      { choiceId: 'sail', label: 'Navegar', enabled: false, blockedReason: 'El faro está apagado' },
    ],
  };
  expect(projected).toStrictEqual(expected);
  projected.paragraphs[0] = 'Cambiado';
  projected.choices[0].enabled = false;
  expect(projectNarrative(graph, start, 'fighter')).toStrictEqual(expected);
  expect(projectNarrative(graph, start, 'wizard').choices).toStrictEqual([
    { choiceId: 'sail', label: 'Navegar', enabled: true, blockedReason: null },
  ]);
});

it('applies assignments together and preserves the other values on a partial update', () => {
  const walk = applyNarrativeChoice(graph, start, 'fighter', 'walk');
  expect(walk.transition).toStrictEqual({
    fromNodeId: 'harbour',
    choiceId: 'walk',
    toNodeId: 'bank',
  });
  expect(walk.position.narrativeState.variables).toStrictEqual({ route: 'LAND', lit: false });
  expect(sail.narrativeState.variables).toStrictEqual({ route: 'SEA', lit: true });
  expect(projectNarrative(graph, walk.position, 'fighter').choices.map((c) => c.choiceId)).toEqual([
    'rest',
  ]);
  expect(projectNarrative(graph, sail, 'wizard').choices.map((c) => c.choiceId)).toEqual([
    'signal',
    'rest',
  ]);
  expect(start).toStrictEqual(createNarrativeState(graph));
});

it('resumes a JSON position identically with reordered keys and advances even without effects', () => {
  const resumed: NarrativePosition = JSON.parse(JSON.stringify(sail));
  resumed.narrativeState.variables = { lit: true, route: 'SEA' };
  const result = applyNarrativeChoice(graph, resumed, 'wizard', 'signal');
  expect(result).toStrictEqual(applyNarrativeChoice(graph, sail, 'wizard', 'signal'));
  expect(result.position.currentNodeId).toBe('end');
  expect(result.position.narrativeState).toStrictEqual(sail.narrativeState);
  expect(result.position.narrativeState.variables).not.toBe(resumed.narrativeState.variables);
  expect(projectNarrative(graph, result.position, 'wizard').choices).toEqual([]);
  expect(() => applyNarrativeChoice(graph, result.position, 'wizard', 'rest')).toThrow(
    expect.objectContaining({ code: 'NARRATIVE_CHECKPOINT' }),
  );
});

it.each([
  ['fighter', 'unknown'],
  ['fighter', 'rest'],
  ['wizard', 'walk'],
  ['fighter', 'sail'],
] as const)('rejects unavailable options uniformly for %s / %s', (classId, id) => {
  expect(() => applyNarrativeChoice(graph, start, classId, id)).toThrow(
    expect.objectContaining({ code: 'CHOICE_NOT_AVAILABLE', message: 'CHOICE_NOT_AVAILABLE' }),
  );
  expect(start).toStrictEqual(createNarrativeState(graph));
  expect(graph.definition).toStrictEqual(raw);
});

it('keeps unconditional and variable-only text for a class-exclusive pair without combining classes', () => {
  expect(projectNarrative(graph, sail, 'wizard').paragraphs).toEqual([
    'Amanece.',
    'El faro está encendido.',
    'La luz reconoce tu hechizo.',
    'El río se calma.',
  ]);
  expect(projectNarrative(graph, sail, null)).toMatchObject({
    paragraphs: ['Amanece.', 'El faro está encendido.', 'El río se calma.'],
    choices: [],
  });
  expect(() => projectNarrative(graph, sail, 'fighter')).toThrow(inconsistent);
  expect(() => applyNarrativeChoice(graph, sail, 'fighter', 'rest')).toThrow(inconsistent);
  const impossible = {
    currentNodeId: 'bank',
    narrativeState: { schemaVersion: 1, variables: { lit: true, route: 'LAND' } },
  } as const;
  expect(narrativeStateSchema.safeParse(impossible.narrativeState).success).toBe(true);
  expect(() => projectNarrative(graph, impossible, null)).toThrow(inconsistent);
  expect(graph.reachableCount).toBe(6);
});

it.each(['cleric', 'bard', undefined] as const)('rejects excluded or unknown class %s', (id) => {
  const invalid = id as NarrativeClassId;
  expect(() => projectNarrative(graph, start, invalid)).toThrow(context);
  expect(() => applyNarrativeChoice(graph, start, invalid, 'walk')).toThrow(context);
});

it('requires a class at compile time and runtime for a choice', () => {
  // @ts-expect-error La lectura pasiva jamás autoriza una escritura.
  const advance = () => applyNarrativeChoice(graph, sail, null, 'rest');
  expect(advance).toThrow(context);
});

it.for<unknown>([
  null,
  {},
  { schemaVersion: '1', variables: { route: 'NONE', lit: false } },
  { schemaVersion: 2, variables: { route: 'NONE', lit: false } },
  { ...start.narrativeState, currentNodeId: 'harbour' },
  { schemaVersion: 1, variables: { lit: false } },
  { schemaVersion: 1, variables: { route: 'NONE', lit: false, unknown: true } },
  { schemaVersion: 1, variables: { route: 'NONE', lit: 'false' } },
  { schemaVersion: 1, variables: { route: 'NONE', lit: 'FALSE' } },
  { schemaVersion: 1, variables: { route: 'SKY', lit: false } },
  { schemaVersion: 1, variables: { route: 'LAND', lit: false } },
  { schemaVersion: 1, variables: { route: 'NONE', lit: false, constructor: true } },
  { schemaVersion: 1, variables: { route: 'NONE', lit: false, ['__proto__']: true } },
  { schemaVersion: 1, variables: { route: 'NONE', lit: false, __proto__: { extra: true } } },
])('rejects corrupt or unreachable state %# on reads and writes', (narrativeState) => {
  const bad = { ...start, narrativeState } as NarrativePosition;
  expect(() => projectNarrative(graph, bad, 'fighter')).toThrow(inconsistent);
  expect(() => applyNarrativeChoice(graph, bad, 'fighter', 'walk')).toThrow(inconsistent);
});

it('requires an exact position with a reachable node', () => {
  for (const bad of [
    { ...start, currentNodeId: 'missing' },
    { ...start, version: 0 },
    { ...start, currentNodeId: 'end' },
  ])
    expect(() => projectNarrative(graph, bad, null)).toThrow(inconsistent);
});

it.each(['tags', 'showInRecap'])(
  'makes %s independent of projection and transition rules',
  (field) => {
    const draft = structuredClone(raw);
    for (const node of draft.nodes) {
      if (field === 'tags') node.tags = ['new'];
      for (const option of node.choices) {
        if (field === 'tags') option.tags = [];
        else option.showInRecap = !option.showInRecap;
      }
    }
    const changed = validateNarrativeGraph(draft, classes);
    for (const classId of classes) {
      const first = classId === 'wizard' ? 'sail' : 'walk';
      const original = applyNarrativeChoice(graph, start, classId, first);
      expect(applyNarrativeChoice(changed, start, classId, first)).toStrictEqual(original);
      const view = projectNarrative(graph, original.position, classId);
      expect(projectNarrative(changed, original.position, classId)).toStrictEqual(view);
      for (const { choiceId } of view.choices) {
        expect(applyNarrativeChoice(changed, original.position, classId, choiceId)).toStrictEqual(
          applyNarrativeChoice(graph, original.position, classId, choiceId),
        );
      }
    }
  },
);
