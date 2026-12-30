import { describe, expect, it } from 'vitest';
import { validateNarrativeGraph, type NarrativeGraph } from '../src/index.js';
import { checkpoint, choice, minimalGraph, scene } from './fixtures/narrative.js';

function accept(graph: NarrativeGraph) {
  expect(validateNarrativeGraph(graph, ['fighter']).definition).toStrictEqual(graph);
}

function reject(graph: NarrativeGraph) {
  expect(() => validateNarrativeGraph(graph, ['fighter'])).toThrow(
    expect.objectContaining({ code: 'INVALID_NARRATIVE_GRAPH' }),
  );
}

function line(length: number): NarrativeGraph {
  const steps = Array.from({ length: length - 1 }, (_, i) =>
    scene('step-' + i, choice('go-' + i, 'step-' + (i + 1))),
  );
  return {
    initialNodeId: 'step-0',
    variables: [],
    nodes: [...steps, checkpoint('step-' + (length - 1))],
  };
}

describe('editorial limits', () => {
  it.each([
    '',
    'abc-',
    '-abc',
    'a--b',
    '1a',
    'Ab',
    'á',
    'a_b',
    'a ',
    '__proto__',
    'prototype',
    'constructor',
  ])('rejects invalid and reserved IDs %j', (id) => {
    const graph = minimalGraph();
    graph.variables.push({ type: 'boolean', id, initial: true });
    reject(graph);
  });

  it.each(['', '_A', '1AB', 'a', 'A-B', 'Á', 'A '])('rejects invalid enum symbol %j', (value) => {
    const graph = minimalGraph();
    graph.variables.push({ type: 'enum', id: 'key', values: ['A', value], initial: 'A' });
    reject(graph);
  });

  it.each([
    '',
    '   ',
    '\u00a0',
    'a\nb',
    'a\u0000b',
    '<script>name</script>',
    '${name}',
    '{{classId}}',
  ])('rejects blank, unsafe or interpolated recap %j', (recap) => {
    const graph = minimalGraph();
    graph.nodes[0].choices[0].recap = recap;
    reject(graph);
  });

  it.each([
    ['title', 96],
    ['text', 800],
    ['label', 120],
    ['recap', 240],
    ['reason', 160],
  ] as const)('measures %s in Unicode code points up to %i', (field, limit) => {
    function withText(text: string) {
      const graph = minimalGraph();
      const node = graph.nodes[0];
      const option = node.choices[0];
      if (field === 'title') node.title = text;
      else if (field === 'text') node.fragments[0].text = text;
      else if (field === 'reason') option.unavailable = { mode: 'BLOCK', reason: text };
      else option[field] = text;
      return graph;
    }
    reject(withText(''));
    accept(withText('🌉'));
    accept(withText('🌉'.repeat(limit)));
    reject(withText('🌉'.repeat(limit + 1)));
  });

  it('accepts 1–64 ASCII characters for IDs and 1–32 for enum symbols', () => {
    function declaration(id: string, value: string) {
      const graph = minimalGraph();
      graph.variables.push({ id, type: 'enum', values: ['A', value], initial: value });
      return graph;
    }
    accept(declaration('x', 'B'));
    accept(declaration('x'.repeat(64), 'B'.repeat(32)));
    reject(declaration('x'.repeat(65), 'B'));
    reject(declaration('x', 'B'.repeat(33)));
  });

  it('allows 2–12 distinct enum values', () => {
    function enumeration(length: number) {
      const graph = minimalGraph();
      const values = Array.from({ length }, (_, i) => 'V_' + i);
      graph.variables.push({ id: 'route', type: 'enum', values, initial: 'V_0' });
      return graph;
    }
    reject(enumeration(1));
    accept(enumeration(2));
    accept(enumeration(12));
    reject(enumeration(13));
  });

  it('allows a full path of 64 nodes but rejects 65', () => {
    accept(line(64));
    reject(line(65));
  });

  it.each([
    ['variables', 16],
    ['fragments', 8],
    ['choices', 6],
    ['fragment predicates', 8],
    ['choice predicates', 8],
    ['effects', 8],
    ['choice tags', 4],
    ['node tags', 4],
  ] as const)('enforces the %s limit at %i', (field, limit) => {
    function sample(length: number) {
      const graph = minimalGraph();
      const node = graph.nodes[0];
      const option = node.choices[0];
      const ids = Array.from({ length }, (_, i) => 'flag-' + i);
      const when = ids.map((variableId) => ({
        kind: 'VARIABLE_IS' as const,
        variableId,
        value: true,
      }));
      graph.variables = ids.map((id) => ({ type: 'boolean', id, initial: true }));
      switch (field) {
        case 'fragments':
          node.fragments = ids.map((text) => ({ text, when: [] }));
          break;
        case 'choices':
          graph.nodes[0] = scene('start', ...ids.map((id) => choice(id)));
          break;
        case 'fragment predicates':
          node.fragments[0].when = when;
          break;
        case 'choice predicates':
          option.when = when;
          break;
        case 'effects':
          option.effects = ids.map((variableId) => ({ kind: 'SET', variableId, value: false }));
          break;
        case 'choice tags':
          option.tags = ids;
          break;
        case 'node tags':
          node.tags = ids;
          break;
      }
      return graph;
    }
    accept(sample(limit));
    reject(sample(limit + 1));
  });
});

// Cada etapa fija un símbolo nuevo, conservando todos los anteriores.
// Por clase se alcanzan 1 + 1 + 6 + 24 + 72 + 288 + 1152 + 3456 = 5000 ternas.
function budgetGraph(): NarrativeGraph {
  const widths = [6, 4, 3, 4, 4, 3];
  const graph: NarrativeGraph = {
    initialNodeId: 'start',
    variables: [],
    nodes: [scene('start', choice('begin', 'step-0'))],
  };
  widths.forEach((length, i) => {
    const id = 'step-' + i;
    const values = Array.from({ length }, (_, j) => 'V' + j);
    graph.variables.push({ id, type: 'enum', values, initial: 'V0' });
    const choices = values.map((value, j) =>
      choice('pick-' + i + '-' + j, 'step-' + (i + 1), {
        effects: [{ kind: 'SET', variableId: id, value }],
      }),
    );
    graph.nodes.push(scene(id, ...choices));
  });
  graph.nodes.push(checkpoint('step-' + widths.length));
  return graph;
}

describe('reachability budget across all classes', () => {
  const classes = ['fighter', 'wizard'];

  it('accepts exactly 10000 distinct triples', () => {
    expect(validateNarrativeGraph(budgetGraph(), classes).reachableCount).toBe(10000);
  });

  it('rejects the 10001st triple reached exclusively by the wizard', () => {
    const graph = budgetGraph();
    const shortcut = choice('fly', 'sky', { when: [{ kind: 'CLASS_IS', classId: 'wizard' }] });
    graph.nodes[0] = scene('start', choice('begin', 'step-0'), shortcut);
    graph.nodes.push(checkpoint('sky'));
    expect(() => validateNarrativeGraph(graph, classes)).toThrow(/10000/);
  });
});
