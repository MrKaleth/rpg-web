import { assign, matches, NarrativeError } from './rules.js';
import {
  narrativePositionSchema,
  type NarrativeClassId,
  type NarrativeNode,
  type NarrativePosition,
} from './schema.js';
import { initialVariables, type ValidatedNarrativeGraph } from './validation.js';

export interface NarrativeProjection {
  currentNodeId: string;
  kind: NarrativeNode['kind'];
  title: string;
  paragraphs: string[];
  choices: {
    choiceId: string;
    label: string;
    enabled: boolean;
    blockedReason: string | null;
  }[];
}

export interface NarrativeTransition {
  fromNodeId: string;
  choiceId: string;
  toNodeId: string;
}

export function createNarrativeState(graph: ValidatedNarrativeGraph): NarrativePosition {
  return {
    currentNodeId: graph.definition.initialNodeId,
    narrativeState: { schemaVersion: 1, variables: initialVariables(graph.definition) },
  };
}

function readPosition(
  graph: ValidatedNarrativeGraph,
  position: NarrativePosition,
  classId: NarrativeClassId | null,
) {
  if (classId !== null && !graph.classes.includes(classId))
    throw new NarrativeError('INVALID_NARRATIVE_CONTEXT');
  const parsed = narrativePositionSchema.safeParse(position);
  if (!parsed.success) throw new NarrativeError('NARRATIVE_STATE_INCONSISTENT');
  const node = graph.resolve(parsed.data, classId);
  if (!node) throw new NarrativeError('NARRATIVE_STATE_INCONSISTENT');
  return { node, variables: parsed.data.narrativeState.variables };
}

export function projectNarrative(
  graph: ValidatedNarrativeGraph,
  position: NarrativePosition,
  classId: NarrativeClassId | null,
): NarrativeProjection {
  const { node, variables } = readPosition(graph, position, classId);
  const paragraphs = node.fragments
    .filter(({ when }) => matches(when, variables, classId))
    .map(({ text }) => text);
  const choices: NarrativeProjection['choices'] = [];
  if (classId !== null) {
    for (const { choiceId, label, when, unavailable } of node.choices) {
      if (matches(when, variables, classId)) {
        choices.push({ choiceId, label, enabled: true, blockedReason: null });
      } else if (unavailable.mode === 'BLOCK') {
        choices.push({ choiceId, label, enabled: false, blockedReason: unavailable.reason });
      }
    }
  }
  return { currentNodeId: node.nodeId, kind: node.kind, title: node.title, paragraphs, choices };
}

export function applyNarrativeChoice(
  graph: ValidatedNarrativeGraph,
  position: NarrativePosition,
  classId: NarrativeClassId,
  choiceId: string,
): { position: NarrativePosition; transition: NarrativeTransition } {
  if (classId === null) throw new NarrativeError('INVALID_NARRATIVE_CONTEXT');
  const { node, variables } = readPosition(graph, position, classId);
  if (node.kind === 'CHECKPOINT') throw new NarrativeError('NARRATIVE_CHECKPOINT');
  const choice = node.choices.find((candidate) => candidate.choiceId === choiceId);
  if (!choice || !matches(choice.when, variables, classId))
    throw new NarrativeError('CHOICE_NOT_AVAILABLE');

  const next: NarrativePosition = {
    currentNodeId: choice.targetNodeId,
    narrativeState: { schemaVersion: 1, variables: assign(variables, choice.effects) },
  };
  if (!graph.resolve(next, classId)) throw new NarrativeError('NARRATIVE_STATE_INCONSISTENT');
  return {
    position: next,
    transition: { fromNodeId: node.nodeId, choiceId, toNodeId: choice.targetNodeId },
  };
}
