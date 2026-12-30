import type { NarrativeChoice, NarrativeGraph, NarrativeNode } from '../../src/index.js';

export function choice(
  choiceId: string,
  targetNodeId = 'end',
  fields: Partial<NarrativeChoice> = {},
): NarrativeChoice {
  return {
    choiceId,
    targetNodeId,
    label: 'Continuar',
    when: [],
    unavailable: { mode: 'HIDE' },
    effects: [],
    recap: 'Se cruzó el puente.',
    showInRecap: false,
    tags: [],
    ...fields,
  };
}

export function scene(nodeId: string, ...choices: NarrativeChoice[]): NarrativeNode {
  return {
    nodeId,
    kind: 'SCENE',
    title: 'El puente',
    fragments: [{ text: 'Amanece.', when: [] }],
    choices,
    tags: [],
  };
}

export function checkpoint(nodeId = 'end'): NarrativeNode {
  return {
    nodeId,
    kind: 'CHECKPOINT',
    title: 'La orilla',
    fragments: [{ text: 'La senda sigue al norte.', when: [] }],
    choices: [],
    tags: [],
  };
}

export function minimalGraph(): NarrativeGraph {
  return {
    initialNodeId: 'start',
    variables: [],
    nodes: [scene('start', choice('cross')), checkpoint()],
  };
}
