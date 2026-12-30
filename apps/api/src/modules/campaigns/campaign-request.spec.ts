import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { parseCreation } from './campaign-request.js';

const key = randomUUID();
const header = 'Idempotency-Key';
const valid = [header, key];
const protagonist = { classId: 'fighter', name: 'Darío' };
const request = { campaignId: 'last-bell', contentVersion: '1.0.0', protagonist };
const invalid = (code: string) => expect.objectContaining({ status: 400, response: { code } });

it('reads header names at even positions and normalizes a single value and the protagonist', () => {
  const headers = ['X-Label', header, 'IDEMPOTENCY-key', '  ' + key.toUpperCase() + '  '];
  const body = {
    protagonist: { name: '  Dari\u0301o ', classId: 'fighter' },
    campaignId: 'last-bell',
    contentVersion: '1.0.0',
  };
  expect(parseCreation(body, headers)).toStrictEqual({ key, payload: request });
  expect(parseCreation(request, valid)).toStrictEqual({ key, payload: request });
});

it.each(
  [
    [],
    ['X-Label', header],
    [header, ''],
    [header, '  '],
    [header, 'invalid'],
    [header, key.replaceAll('-', '')],
    [header, key + ',' + key],
    [header, key, header, key],
    [header, key, header, randomUUID()],
    [header, key, header.toLowerCase(), key],
    [header, '', 'X-Other', 'ok', header, key],
    [header],
  ].map((headers) => ({ headers })),
)('rejects invalid raw headers in case %#', ({ headers }) => {
  expect(() => parseCreation(request, headers)).toThrow(invalid('INVALID_IDEMPOTENCY_KEY'));
});

it.each(['fighter', 'cleric', 'wizard'])('leaves eligibility of %s to the campaign', (classId) => {
  const payload = {
    campaignId: 'retired',
    contentVersion: '0.2.0',
    protagonist: { name: '  Ann  Lee  ', classId },
  };
  expect(parseCreation(payload, valid)).toStrictEqual({
    key,
    payload: { ...payload, protagonist: { name: 'Ann Lee', classId } },
  });
});

it.each([
  null,
  false,
  {},
  { ...request, campaignId: '' },
  { ...request, campaignId: 'last bell' },
  { ...request, contentVersion: '01.0.0' },
  { ...request, contentVersion: 1 },
  { ...request, protagonist: null },
  { ...request, protagonist: [] },
  { ...request, protagonist: { classId: 'fighter' } },
  { ...request, protagonist: { name: 'Ana' } },
  ...['', 'WIZARD', 'wizard ', 'rogue', 'constructor', 2, null].map((classId) => ({
    ...request,
    protagonist: { ...protagonist, classId },
  })),
  ...['A', 'Ana\n', 'A'.repeat(25), '---', null, 2].map((name) => ({
    ...request,
    protagonist: { ...protagonist, name },
  })),
])('rejects malformed or incomplete creation case %#', (body) => {
  expect(() => parseCreation(body, valid)).toThrow(invalid('INVALID_REQUEST'));
});

it.each([
  'userId',
  'partyId',
  'campaignRunId',
  'level',
  'experience',
  'gold',
  'progressionMode',
  'rulesetVersion',
  'maxHp',
  'attributes',
  'protagonistOrdinal',
  'isProtagonist',
  'status',
  'creationKey',
  'creationFingerprint',
])('rejects client-supplied %s at either depth', (field) => {
  const extra = { [field]: 'other' };
  expect(() => parseCreation({ ...request, ...extra }, valid)).toThrow(invalid('INVALID_REQUEST'));
  expect(() =>
    parseCreation({ ...request, protagonist: { ...protagonist, ...extra } }, valid),
  ).toThrow(invalid('INVALID_REQUEST'));
});
