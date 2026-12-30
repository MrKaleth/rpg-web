import { describe, expect, it } from 'vitest';
import { validateNarrativeGraph, type NarrativeGraph } from '../src/index.js';
import { checkpoint, choice, minimalGraph, scene } from './fixtures/narrative.js';

const edition = 'bridge@1.0.0';
const wizard = { kind: 'CLASS_IS', classId: 'wizard' } as const;
const fighter = { kind: 'CLASS_IS', classId: 'fighter' } as const;
const flag = { id: 'open', type: 'boolean', initial: false } as const;
const closed = { kind: 'VARIABLE_IS', variableId: flag.id, value: false } as const;
const open = { kind: 'SET', variableId: flag.id, value: true } as const;
const route = { id: 'route', type: 'enum' as const, values: ['LAND', 'SEA'], initial: 'LAND' };

function reject(graph: unknown, classes = ['fighter'], detail?: RegExp) {
  const validate = () => validateNarrativeGraph(graph, classes, edition);
  expect(validate).toThrow(
    expect.objectContaining({
      code: 'INVALID_NARRATIVE_GRAPH',
      message: expect.stringContaining(edition),
    }),
  );
  if (detail) expect(validate).toThrow(detail);
}

describe('narrative definitions', () => {
  it('accepts a minimal graph with no variables after JSON serialization', () => {
    const graph = minimalGraph();
    const validated = validateNarrativeGraph(JSON.parse(JSON.stringify(graph)), ['fighter']);
    expect(validated.definition).toStrictEqual(graph);
    expect(validated.reachableCount).toBe(2);
  });

  it.each([
    { initialNodeId: undefined },
    { initialNodeId: 'missing' },
    { initialNodeId: 'end' },
    { counters: [] },
    { classes: ['fighter'] },
    { nodes: [scene('start', choice('cross'))] },
    { nodes: [scene('start', choice('cross')), scene('end', choice('back', 'start'))] },
    { nodes: [...minimalGraph().nodes, checkpoint()] },
    {
      nodes: [
        scene('start', choice('same', 'middle')),
        scene('middle', choice('same')),
        checkpoint(),
      ],
    },
    { variables: [flag, flag] },
    { variables: [{ ...flag, type: 'counter' }] },
    { variables: [{ ...flag, initial: 'false' }] },
    { variables: [{ ...flag, initial: 0 }] },
    { variables: [{ ...flag, values: ['TRUE', 'FALSE'] }] },
    { variables: [{ ...route, values: ['LAND', 'LAND'] }] },
    { variables: [{ ...route, initial: 'AIR' }] },
    { variables: [{ ...route, initial: false }] },
  ])('rejects invalid roots, nodes and declarations %#', (patch) => {
    reject({ ...minimalGraph(), ...patch });
  });

  it.each([{ classes: [] }, { classes: ['bard'] }, { classes: ['fighter', 'fighter'] }])(
    'rejects invalid campaign classes $classes',
    ({ classes }) => reject(minimalGraph(), classes),
  );

  it.each([
    { kind: 'BRANCH' },
    { kind: 'ENDED' },
    { onEnter: [open] },
    { choices: [] },
    { tags: ['arrival', 'arrival'] },
    { fragments: [] },
    { fragments: [{ text: 'Amanece.', when: [], html: true }] },
    { fragments: [{ text: 'Amanece.', when: [{ ...closed, variableId: 'missing' }] }] },
    { fragments: [{ text: 'Amanece.', when: [closed, closed] }] },
  ])('rejects unsupported node or fragment fields %#', (patch) => {
    const graph = minimalGraph();
    graph.variables.push(flag);
    Object.assign(graph.nodes[0], patch);
    reject(graph);
  });

  it('rejects checkpoint exits even when they lead to another checkpoint', () => {
    const graph = minimalGraph();
    graph.nodes.push(checkpoint('other'));
    Object.assign(graph.nodes[1], { choices: [choice('again', 'other')] });
    reject(graph);
  });

  it.each([
    { targetNodeId: 'missing' },
    { tags: ['continue', 'continue'] },
    { showInRecap: 'true' },
    { script: () => true },
    { unavailable: { mode: 'HIDE', reason: 'Inaccesible' } },
    { unavailable: { mode: 'BLOCK' } },
    { unavailable: { mode: 'BLOCK', reason: ' ' } },
    { when: [{ kind: 'ALWAYS' }] },
    { when: [{ ...fighter, classId: 'bard' }] },
    { when: [wizard] },
    { when: [fighter, fighter] },
    { when: [fighter, wizard] },
    { when: [closed, closed] },
    { when: [closed, { ...closed, value: true }] },
    { when: [{ ...closed, variableId: 'missing' }] },
    { when: [{ ...closed, value: 'FALSE' }] },
    { when: [{ ...closed, variableId: 'route', value: 'AIR' }] },
    { when: [{ ...closed, extra: true }] },
    { effects: [{ ...open, kind: 'ADD' }] },
    { effects: [{ ...open, variableId: 'missing' }] },
    { effects: [{ ...open, value: 'true' }] },
    { effects: [{ ...open, value: 'TRUE' }] },
    { effects: [{ ...open, variableId: 'route', value: 'AIR' }] },
    { effects: [{ ...open, extra: true }] },
    { effects: [open, open] },
    { effects: [open, { ...open, value: false }] },
  ])('rejects invalid choices, predicates and effects %#', (patch) => {
    const graph = minimalGraph();
    graph.variables.push(flag, route);
    Object.assign(graph.nodes[0].choices[0], patch);
    reject(graph);
  });

  it('identifies the offending field in the edition', () => {
    const graph = minimalGraph();
    graph.nodes[0].choices[0].label = '';
    reject(graph, ['fighter'], /nodes\.0\.choices\.0\.label/);
  });

  it('distinguishes an excluded class from a choice that is never enabled', () => {
    const graph = minimalGraph();
    graph.nodes[0] = scene('start', choice('walk'), choice('fly', 'end', { when: [wizard] }));
    reject(graph, ['fighter'], /when\.0\.classId/);
  });
});

describe('structural cycles', () => {
  it.each(
    [
      [scene('start', choice('loop', 'start'), choice('finish'))],
      [
        scene('start', choice('go', 'next')),
        scene('next', choice('back', 'start'), choice('finish')),
      ],
      [
        scene('start', choice('go', 'next')),
        scene('next', choice('further', 'far')),
        scene('far', choice('back', 'start'), choice('finish')),
      ],
      [
        scene(
          'start',
          choice('finish'),
          choice('loop', 'start', { when: [{ ...closed, value: true }] }),
        ),
      ],
      [
        scene('start', choice('finish')),
        scene('x', choice('xy', 'y')),
        scene('y', choice('yx', 'x')),
      ],
    ].map((nodes) => ({ nodes })),
  )('finds a cycle irrespective of reachability %#', ({ nodes }) => {
    reject(
      { initialNodeId: 'start', variables: [flag], nodes: [...nodes, checkpoint()] },
      ['fighter'],
      /cycle/i,
    );
  });
});

describe('reachable narrative states', () => {
  it.each([{ mode: 'HIDE' }, { mode: 'BLOCK', reason: 'Hace falta magia.' }] as const)(
    'counts the shared checkpoint for both classes and excludes a $mode edge for only the fighter',
    (unavailable) => {
      const graph: NarrativeGraph = {
        initialNodeId: 'start',
        variables: [],
        nodes: [
          scene('start', choice('walk'), choice('fly', 'sky', { when: [wizard], unavailable })),
          scene('sky', choice('land')),
          checkpoint(),
        ],
      };
      expect(validateNarrativeGraph(graph, ['fighter', 'wizard']).reachableCount).toBe(5);
    },
  );

  it.each([{ mode: 'HIDE' }, { mode: 'BLOCK', reason: 'Hace falta magia.' }] as const)(
    'rejects a fighter stranded by $mode even when a wizard can proceed',
    (unavailable) => {
      const graph = minimalGraph();
      graph.nodes[0] = scene('start', choice('fly', 'end', { when: [wizard], unavailable }));
      reject(graph, ['wizard', 'fighter'], /fighter/);
    },
  );

  it.each([0, 1])('requires a paragraph for each class at node %i', (index) => {
    const graph = minimalGraph();
    graph.nodes[index].fragments[0].when = [wizard];
    reject(graph, ['wizard', 'fighter'], /fighter/);
  });

  it('rejects an unreachable node', () => {
    const graph = minimalGraph();
    graph.nodes.push(checkpoint('orphan'));
    reject(graph);
  });

  it('rejects a permanently disabled choice even with a reachable target and a legal exit', () => {
    const graph = minimalGraph();
    graph.variables.push(flag);
    graph.nodes[0] = scene(
      'start',
      choice('walk'),
      choice('swim', 'end', { when: [{ ...closed, value: true }] }),
    );
    reject(graph);
  });

  it('rejects an invisible fragment even beside a visible one', () => {
    const graph = minimalGraph();
    graph.variables.push(flag);
    graph.nodes[1].fragments.push({
      text: 'La puerta se abre.',
      when: [{ ...closed, value: true }],
    });
    reject(graph);
  });

  it('checks both valuations after reconvergence and detects a dead end for just one', () => {
    const graph: NarrativeGraph = {
      initialNodeId: 'start',
      variables: [flag],
      nodes: [
        scene('start', choice('left', 'land'), choice('right', 'sea', { effects: [open] })),
        scene('land', choice('walk', 'gate')),
        scene('sea', choice('sail', 'gate')),
        scene(
          'gate',
          choice('knock', 'end', { when: [closed] }),
          choice('enter', 'end', { when: [{ ...closed, value: true }] }),
        ),
        checkpoint(),
      ],
    };
    expect(validateNarrativeGraph(graph, ['fighter']).reachableCount).toBe(7);
    graph.nodes[3].choices.pop();
    reject(graph, ['fighter'], /gate/);
  });

  it('merges identical states despite reversed declaration and assignment order', () => {
    const coast = { ...open, variableId: 'route', value: 'SEA' };
    const graph: NarrativeGraph = {
      initialNodeId: 'start',
      variables: [route, flag],
      nodes: [
        scene(
          'start',
          choice('left', 'end', { effects: [open, coast] }),
          choice('right', 'end', { effects: [coast, open] }),
        ),
        checkpoint(),
      ],
    };
    expect(validateNarrativeGraph(graph, ['cleric']).reachableCount).toBe(2);
    graph.variables.reverse();
    expect(validateNarrativeGraph(graph, ['cleric']).reachableCount).toBe(2);
  });
});
