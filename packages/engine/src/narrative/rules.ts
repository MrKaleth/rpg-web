import type {
  NarrativeClassId,
  NarrativeEffect,
  NarrativePredicate,
  NarrativeState,
} from './schema.js';

export type NarrativeErrorCode =
  | 'INVALID_NARRATIVE_GRAPH'
  | 'NARRATIVE_STATE_INCONSISTENT'
  | 'INVALID_NARRATIVE_CONTEXT'
  | 'CHOICE_NOT_AVAILABLE'
  | 'NARRATIVE_CHECKPOINT';

export class NarrativeError extends Error {
  constructor(
    readonly code: NarrativeErrorCode,
    message: string = code,
  ) {
    super(message);
  }
}

export type Variables = NarrativeState['variables'];

export function matches(
  when: readonly NarrativePredicate[],
  variables: Variables,
  classId: NarrativeClassId | null,
) {
  return when.every((predicate) =>
    predicate.kind === 'CLASS_IS'
      ? predicate.classId === classId
      : variables[predicate.variableId] === predicate.value,
  );
}

export function assign(variables: Variables, effects: readonly NarrativeEffect[]): Variables {
  const next = { ...variables };
  for (const effect of effects) next[effect.variableId] = effect.value;
  return next;
}
