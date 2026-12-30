import { z } from 'zod';

export const narrativeClassIdSchema = z.enum(['fighter', 'cleric', 'wizard']);
export const narrativeIdSchema = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
  .refine((id) => id !== 'constructor' && id !== 'prototype', 'Reserved identifier');

const symbol = z.string().regex(/^[A-Z][A-Z0-9_]{0,31}$/);
const value = z.union([z.boolean(), symbol]);

function text(limit: number) {
  return z
    .string()
    .refine((s) => Array.from(s).length <= limit, 'Text exceeds ' + limit + ' code points')
    .regex(/\S/u, 'Blank text')
    .refine((s) => !/[\p{Cc}\p{Cs}{}]|<[^>]*>/u.test(s), 'Expected plain text without templates');
}

function distinct(values: readonly string[]) {
  return new Set(values).size === values.length;
}

export const narrativeClassesSchema = z
  .array(narrativeClassIdSchema)
  .min(1)
  .refine(distinct, 'Duplicate class');
const tags = z.array(narrativeIdSchema).max(4).refine(distinct, 'Duplicate tag');
const variable = z.discriminatedUnion('type', [
  z.strictObject({ id: narrativeIdSchema, type: z.literal('boolean'), initial: z.boolean() }),
  z.strictObject({
    id: narrativeIdSchema,
    type: z.literal('enum'),
    values: z.array(symbol).min(2).max(12).refine(distinct, 'Duplicate enum symbol'),
    initial: symbol,
  }),
]);

const reference = { variableId: narrativeIdSchema, value };
const predicate = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('CLASS_IS'), classId: narrativeClassIdSchema }),
  z.strictObject({ kind: z.literal('VARIABLE_IS'), ...reference }),
]);
const when = z.array(predicate).max(8);
const effect = z.strictObject({ kind: z.literal('SET'), ...reference });
const choice = z.strictObject({
  choiceId: narrativeIdSchema,
  label: text(120),
  targetNodeId: narrativeIdSchema,
  when,
  unavailable: z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('HIDE') }),
    z.strictObject({ mode: z.literal('BLOCK'), reason: text(160) }),
  ]),
  effects: z.array(effect).max(8),
  recap: text(240),
  showInRecap: z.boolean(),
  tags,
});

const node = {
  nodeId: narrativeIdSchema,
  title: text(96),
  fragments: z
    .array(z.strictObject({ text: text(800), when }))
    .min(1)
    .max(8),
  tags,
};

export const narrativeGraphSchema = z.strictObject({
  initialNodeId: narrativeIdSchema,
  variables: z.array(variable).max(16),
  nodes: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({
          ...node,
          kind: z.literal('SCENE'),
          choices: z.array(choice).min(1).max(6),
        }),
        z.strictObject({ ...node, kind: z.literal('CHECKPOINT'), choices: z.tuple([]) }),
      ]),
    )
    .min(2)
    .max(64),
});

// z.record omite __proto__ al copiar el objeto. Rechazar la clave antes de que se pierda.
const variables = z
  .custom<Record<string, unknown>>(
    (input) =>
      typeof input === 'object' &&
      input !== null &&
      (Object.getPrototypeOf(input) === Object.prototype ||
        Object.getPrototypeOf(input) === null) &&
      !Object.hasOwn(input, '__proto__') &&
      Object.keys(input).length <= 16,
  )
  .pipe(z.record(narrativeIdSchema, value));

export const narrativeStateSchema = z.strictObject({
  schemaVersion: z.literal(1),
  variables,
});
export const narrativePositionSchema = z.strictObject({
  currentNodeId: narrativeIdSchema,
  narrativeState: narrativeStateSchema,
});

export type NarrativeGraph = z.infer<typeof narrativeGraphSchema>;
export type NarrativeClassId = z.infer<typeof narrativeClassIdSchema>;
export type NarrativeNode = NarrativeGraph['nodes'][number];
export type NarrativeChoice = z.infer<typeof choice>;
export type NarrativePredicate = z.infer<typeof predicate>;
export type NarrativeEffect = z.infer<typeof effect>;
export type NarrativeState = z.infer<typeof narrativeStateSchema>;
export type NarrativePosition = z.infer<typeof narrativePositionSchema>;
