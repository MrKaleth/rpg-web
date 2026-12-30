import { createHash } from 'node:crypto';
import { narrativeIdSchema } from '@rpg/engine';
import { z } from 'zod';
import { classIdSchema } from '../content/campaigns.js';
import { identifier, version } from '../content/identifiers.js';
import { parse } from '../strict-request.js';
import { normalizeProtagonistName } from './protagonist-name.js';

const request = z.strictObject({
  campaignId: identifier,
  contentVersion: version,
  protagonist: z.strictObject({
    name: z.preprocess(normalizeProtagonistName, z.string()),
    classId: classIdSchema,
  }),
});

export type CreateCampaignRequest = z.infer<typeof request>;

const singleKey = z.tuple([z.string().trim().toLowerCase().pipe(z.uuid())]);

export function idempotencyKey(rawHeaders: readonly string[]) {
  // Node conserva cada línea en rawHeaders aunque haya combinado headers del mismo nombre.
  const values: string[] = [];
  for (let i = 0; i < rawHeaders.length; i += 2) {
    if (rawHeaders[i].toLowerCase() === 'idempotency-key') values.push(rawHeaders[i + 1]);
  }
  const [key] = parse(singleKey, values, 'INVALID_IDEMPOTENCY_KEY');
  return key;
}

export function parseCreation(body: unknown, rawHeaders: readonly string[]) {
  return { key: idempotencyKey(rawHeaders), payload: parse(request, body) };
}

export const runId = z.uuid().toLowerCase();
const decision = z.strictObject({
  expectedVersion: z.int().min(0).max(2147483646),
  choiceId: narrativeIdSchema,
});

export function decisionFingerprint(
  campaignRunId: string,
  expectedVersion: number,
  choiceId: string,
) {
  const values = ['campaign-decision-v1', campaignRunId.toLowerCase(), expectedVersion, choiceId];
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

export function parseDecision(
  id: string,
  body: unknown,
  rawHeaders: readonly string[],
  query: unknown,
) {
  const requestKey = idempotencyKey(rawHeaders);
  const campaignRunId = parse(runId, id, 'INVALID_CAMPAIGN_RUN_ID');
  parse(z.strictObject({}), query);
  const { expectedVersion, choiceId } = parse(decision, body);
  return {
    campaignRunId,
    requestKey,
    expectedVersion,
    choiceId,
    requestFingerprint: decisionFingerprint(campaignRunId, expectedVersion, choiceId),
  };
}

export type DecisionCommand = ReturnType<typeof parseDecision> & { userId: string };
