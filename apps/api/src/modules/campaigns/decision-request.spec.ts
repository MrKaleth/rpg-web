import { createHash, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { isCreationConflict, isDecisionConflict } from './campaign-errors.js';
import { decisionFingerprint, parseDecision } from './campaign-request.js';

const id = 'af54cf34-a78d-4272-8114-fa0e40331ba4';
const command = { expectedVersion: 3, choiceId: 'aid-wounded' };
const key = randomUUID();
const headers = ['other', 'Idempotency-Key', 'iDeMpOtEnCy-KeY', ' ' + key.toUpperCase() + ' '];
const known = 'f65a729d572d1b957bd7b985664f0cf5064e4002046c60f80cb84f7ebbd40705';

it('matches the independent decision vector regardless of property order, UUID case or key', () => {
  expect(parseDecision(id.toUpperCase(), command, headers, {})).toStrictEqual({
    ...command,
    campaignRunId: id,
    requestKey: key,
    requestFingerprint: known,
  });
  expect(
    parseDecision(
      id,
      { choiceId: 'aid-wounded', expectedVersion: 3 },
      ['Idempotency-Key', randomUUID()],
      {},
    ).requestFingerprint,
  ).toBe(known);
  expect(decisionFingerprint(randomUUID(), 3, command.choiceId)).not.toBe(known);
  expect(decisionFingerprint(id, 2, command.choiceId)).not.toBe(known);
  expect(decisionFingerprint(id, 3, 'hear-lookouts')).not.toBe(known);
  expect(
    createHash('sha256')
      .update(JSON.stringify(['create-campaign-v1', id, 3, command.choiceId]))
      .digest('hex'),
  ).not.toBe(known);
});

it.each([
  { choiceId: 'a', expectedVersion: 0 },
  { choiceId: 'a'.repeat(64), expectedVersion: 2147483646 },
])('accepts both inclusive bounds (%#)', (body) => {
  expect(parseDecision(id, body, headers, {})).toMatchObject(body);
});
it.each([' a', 'a ', 'A', '__proto__', 'a--b', 'constructor', 'prototype', 'a'.repeat(65)])(
  'does not normalize invalid choice IDs (%#)',
  (choiceId) => {
    expect(() => parseDecision(id, { ...command, choiceId }, headers, {})).toThrow();
  },
);

const index = 'campaign_decisions_user_request_key_key';
const cause = { kind: 'UniqueConstraintViolation', originalCode: '23505', constraint: { index } };
function violation(detail: unknown, modelName = 'CampaignDecision', code = 'P2002') {
  return new Prisma.PrismaClientKnownRequestError('Internal', {
    clientVersion: Prisma.prismaVersion.client,
    code,
    meta: { modelName, driverAdapterError: { cause: detail } },
  });
}

it('keeps the physical creation and decision indexes distinct', () => {
  for (const error of [violation(cause), { code: '23505', constraint: index }]) {
    expect(isDecisionConflict(error)).toBe(true);
    expect(isCreationConflict(error)).toBe(false);
  }
});
it.each([
  violation(undefined),
  violation(cause, 'CampaignRun'),
  violation(cause, 'CampaignDecision', 'P2003'),
  violation({ ...cause, originalCode: 23505 }),
  violation({ ...cause, kind: 'ForeignKeyConstraintViolation' }),
  violation({ ...cause, constraint: { fields: ['user_id', 'request_key'] } }),
  ...[
    index + '_other',
    'campaign_decisions_run_version_after_key',
    'campaign_runs_user_creation_key_key',
    'campaign_decisions_pkey',
  ].map((other) => violation({ ...cause, constraint: { index: other } })),
  { code: '23505', message: index },
  { code: '22003', constraint: index },
  { code: 'P2002', meta: { modelName: 'CampaignDecision', driverAdapterError: { cause } } },
])('never recovers unrelated or ambiguous conflicts (%#)', (error) =>
  expect(isDecisionConflict(error)).toBe(false),
);
