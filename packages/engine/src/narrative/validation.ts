import { assign, matches, NarrativeError, type Variables } from './rules.js';
import {
  narrativeClassesSchema,
  narrativeGraphSchema,
  type NarrativeClassId,
  type NarrativeGraph,
  type NarrativeNode,
  type NarrativePosition,
  type NarrativePredicate,
} from './schema.js';

const maxStates = 10_000;
type Frozen<T> = T extends object ? { readonly [K in keyof T]: Frozen<T[K]> } : T;
type Fail = (path: string, reason: string) => never;

export interface ValidatedNarrativeGraph {
  readonly definition: Frozen<NarrativeGraph>;
  readonly classes: readonly NarrativeClassId[];
  readonly reachableCount: number;
  readonly resolve: (
    position: NarrativePosition,
    classId: NarrativeClassId | null,
  ) => Frozen<NarrativeNode> | undefined;
}

function freeze(value: object): void {
  for (const child of Object.values(value)) {
    if (child !== null && typeof child === 'object') freeze(child);
  }
  Object.freeze(value);
}

export function initialVariables(graph: Frozen<NarrativeGraph>): Variables {
  return Object.fromEntries(graph.variables.map(({ id, initial }) => [id, initial]));
}

function checkReferences(graph: NarrativeGraph, classes: NarrativeClassId[], fail: Fail) {
  const variables = new Map<string, NarrativeGraph['variables'][number]>();
  graph.variables.forEach((variable, index) => {
    const path = `variables.${index}`;
    if (variables.has(variable.id)) fail(path + '.id', 'Duplicate variable ' + variable.id);
    if (variable.type === 'enum' && !variable.values.includes(variable.initial))
      fail(path + '.initial', 'Initial value outside enum ' + variable.id);
    variables.set(variable.id, variable);
  });

  function checkValue(path: string, id: string, value: string | boolean) {
    const variable = variables.get(id);
    if (!variable) fail(path + '.variableId', 'Unknown variable ' + id);
    const valid =
      variable.type === 'boolean'
        ? typeof value === 'boolean'
        : typeof value === 'string' && variable.values.includes(value);
    if (!valid) fail(path + '.value', 'Value outside domain of ' + id);
  }

  function checkCondition(path: string, when: NarrativePredicate[]) {
    const seen = new Set<string>();
    when.forEach((predicate, index) => {
      const field = path + '.when.' + index;
      // El marcador de clase queda fuera del alfabeto de los identificadores.
      const key = predicate.kind === 'CLASS_IS' ? '@class' : predicate.variableId;
      if (seen.has(key)) fail(field, 'Repeated or contradictory predicate on ' + key);
      seen.add(key);
      if (predicate.kind === 'VARIABLE_IS')
        checkValue(field, predicate.variableId, predicate.value);
      else if (!classes.includes(predicate.classId))
        fail(field + '.classId', 'Class excluded from edition');
    });
  }

  const nodes = new Map<string, NarrativeNode>();
  graph.nodes.forEach((node, i) => {
    if (nodes.has(node.nodeId)) fail(`nodes.${i}.nodeId`, 'Duplicate node ' + node.nodeId);
    nodes.set(node.nodeId, node);
  });
  if (nodes.get(graph.initialNodeId)?.kind !== 'SCENE')
    fail('initialNodeId', 'Expected an existing SCENE');
  if (!graph.nodes.some((node) => node.kind === 'CHECKPOINT')) fail('nodes', 'Missing CHECKPOINT');

  const choices = new Set<string>();
  graph.nodes.forEach((node, i) => {
    node.fragments.forEach(({ when }, j) => checkCondition(`nodes.${i}.fragments.${j}`, when));
    node.choices.forEach((choice, j) => {
      const path = `nodes.${i}.choices.${j}`;
      if (choices.has(choice.choiceId))
        fail(path + '.choiceId', 'Duplicate choice ' + choice.choiceId);
      choices.add(choice.choiceId);
      if (!nodes.has(choice.targetNodeId))
        fail(path + '.targetNodeId', 'Unknown node ' + choice.targetNodeId);
      checkCondition(path, choice.when);
      const assigned = new Set<string>();
      choice.effects.forEach(({ variableId, value }, k) => {
        const field = path + '.effects.' + k;
        if (assigned.has(variableId)) fail(field, 'Duplicate assignment to ' + variableId);
        assigned.add(variableId);
        checkValue(field, variableId, value);
      });
    });
  });
  return nodes;
}

// Se comprueban también los componentes desconectados y las aristas nunca habilitadas.
function checkCycles(nodes: Map<string, NarrativeNode>, fail: Fail) {
  const active = new Set<string>();
  const complete = new Set<string>();
  function visit(node: NarrativeNode) {
    if (complete.has(node.nodeId)) return;
    active.add(node.nodeId);
    for (const { choiceId, targetNodeId } of node.choices) {
      if (active.has(targetNodeId))
        fail(
          `nodes[${node.nodeId}].choices[${choiceId}].targetNodeId`,
          'Structural cycle to ' + targetNodeId,
        );
      visit(nodes.get(targetNodeId)!);
    }
    active.delete(node.nodeId);
    complete.add(node.nodeId);
  }
  for (const node of nodes.values()) visit(node);
}

function explore(
  graph: NarrativeGraph,
  classes: NarrativeClassId[],
  nodes: Map<string, NarrativeNode>,
  fail: Fail,
) {
  const keys = graph.variables.map(({ id }) => id).sort();
  const reached = new Set<string>();
  const visited = new Set<string>();
  const visible = new Set<NarrativeNode['fragments'][number]>();
  const enabled = new Set<string>();

  // Las claves son fijas para toda la edición. Solo hay que serializar los valores en ese orden.
  function key(nodeId: string, variables: Variables, classId: NarrativeClassId) {
    return JSON.stringify([nodeId, classId, ...keys.map((id) => variables[id])]);
  }

  function visit(nodeId: string, variables: Variables, classId: NarrativeClassId) {
    const identity = key(nodeId, variables, classId);
    if (reached.has(identity)) return;
    const path = `nodes[${nodeId}]`;
    const witness = () => `${classId} ${JSON.stringify(variables)}`;
    if (reached.size >= maxStates)
      fail(path, `Exceeded ${maxStates} reachable states at ${witness()}`);
    reached.add(identity);
    visited.add(nodeId);
    const node = nodes.get(nodeId)!;
    const paragraphs = node.fragments.filter((fragment) =>
      matches(fragment.when, variables, classId),
    );
    if (!paragraphs.length) fail(path + '.fragments', 'No visible paragraph for ' + witness());
    for (const fragment of paragraphs) visible.add(fragment);
    if (node.kind === 'CHECKPOINT') return;

    const options = node.choices.filter((choice) => matches(choice.when, variables, classId));
    if (!options.length) fail(path + '.choices', 'No enabled choice for ' + witness());
    for (const choice of options) {
      enabled.add(choice.choiceId);
      visit(choice.targetNodeId, assign(variables, choice.effects), classId);
    }
  }

  const initial = initialVariables(graph);
  for (const classId of classes) visit(graph.initialNodeId, initial, classId);
  for (const node of graph.nodes) {
    if (!visited.has(node.nodeId)) fail('nodes', 'Unreachable node ' + node.nodeId);
  }
  graph.nodes.forEach((node, i) => {
    node.fragments.forEach((fragment, j) => {
      if (!visible.has(fragment)) fail(`nodes.${i}.fragments.${j}`, 'Fragment never visible');
    });
    node.choices.forEach((choice, j) => {
      if (!enabled.has(choice.choiceId))
        fail(`nodes.${i}.choices.${j}`, 'Choice never enabled: ' + choice.choiceId);
    });
  });

  // El índice solo se consulta mediante esta función. La proyección pasiva exige una terna completa.
  const resolve: ValidatedNarrativeGraph['resolve'] = (
    { currentNodeId, narrativeState },
    classId,
  ) => {
    const { variables } = narrativeState;
    if (
      Object.keys(variables).length !== keys.length ||
      !keys.every((id) => Object.hasOwn(variables, id))
    )
      return;
    const has = (id: NarrativeClassId) => reached.has(key(currentNodeId, variables, id));
    if (classId === null ? classes.some(has) : has(classId)) return nodes.get(currentNodeId);
    return undefined;
  };
  return { reachableCount: reached.size, resolve };
}

export function validateNarrativeGraph(
  input: unknown,
  classes: readonly string[],
  edition = 'narrative',
): ValidatedNarrativeGraph {
  const fail: Fail = (path, reason) => {
    throw new NarrativeError('INVALID_NARRATIVE_GRAPH', `${edition} · ${path}: ${reason}`);
  };
  const allowed = narrativeClassesSchema.safeParse(classes);
  if (!allowed.success) fail('classes', allowed.error.message);
  const parsed = narrativeGraphSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    fail(issue.path.join('.') || 'graph', issue.message);
  }
  const graph = parsed.data;
  const nodes = checkReferences(graph, allowed.data, fail);
  checkCycles(nodes, fail);
  const index = explore(graph, allowed.data, nodes, fail);
  // Zod ya ha creado una copia independiente de los datos de autoría.
  freeze(graph);
  return Object.freeze({ definition: graph, classes: Object.freeze(allowed.data), ...index });
}
