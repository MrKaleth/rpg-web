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

export function parseCreation(body: unknown, rawHeaders: readonly string[]) {
  // Node conserva cada línea en rawHeaders aunque haya combinado headers del mismo nombre.
  const values: string[] = [];
  for (let i = 0; i < rawHeaders.length; i += 2) {
    if (rawHeaders[i].toLowerCase() === 'idempotency-key') values.push(rawHeaders[i + 1]);
  }
  const [key] = parse(singleKey, values, 'INVALID_IDEMPOTENCY_KEY');
  return { key, payload: parse(request, body) };
}
