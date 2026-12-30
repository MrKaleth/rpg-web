import { createHash, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { ContentService } from '../content/content.service.js';
import { CurrentUserService } from '../users/current-user.service.js';
import { isCreationConflict } from './campaign-errors.js';
import { CampaignRepository } from './campaign.repository.js';
import { CampaignsService } from './campaigns.service.js';

const index = 'campaign_runs_user_creation_key_key';
const cause = { kind: 'UniqueConstraintViolation', originalCode: '23505', constraint: { index } };
function databaseError(detail: unknown, code = 'P2002', modelName = 'CampaignRun') {
  return new Prisma.PrismaClientKnownRequestError('Internal error', {
    code,
    clientVersion: Prisma.prismaVersion.client,
    meta: { modelName, driverAdapterError: { cause: detail } },
  });
}

describe('campaign creation errors', () => {
  it('recognizes the exact creation index from PrismaPg and pg', () => {
    expect(isCreationConflict(databaseError(cause))).toBe(true);
    expect(isCreationConflict({ code: '23505', constraint: index })).toBe(true);
  });
  it.each([
    databaseError(undefined),
    databaseError({ ...cause, constraint: { fields: ['user_id', 'creation_key'] } }),
    databaseError({ ...cause, constraint: { index: index + '_other' } }),
    databaseError({ ...cause, kind: 'ForeignKeyConstraintViolation' }),
    databaseError({ ...cause, originalCode: '23503' }),
    databaseError(cause, 'P2003'),
    databaseError(cause, 'P2002', 'Party'),
    { code: '23503', constraint: index },
    { code: '23505', constraint: 'campaign_runs_pkey' },
    { code: '23505', message: index },
    new Error(index),
  ])('does not recover ambiguous or unrelated errors (%#)', (error) => {
    expect(isCreationConflict(error)).toBe(false);
  });
});

async function serviceFixture() {
  const userId = randomUUID();
  const current = { getCurrentUserId: vi.fn(async () => userId) };
  const content = new ContentService();
  const repository = {
    creation: vi.fn<CampaignRepository['creation']>().mockResolvedValue(null),
    insert: vi.fn<CampaignRepository['insert']>().mockImplementation(async (prepare) => {
      prepare();
      return randomUUID();
    }),
  };
  const module = await Test.createTestingModule({
    providers: [
      CampaignsService,
      { provide: CurrentUserService, useValue: current },
      { provide: ContentService, useValue: content },
      { provide: CampaignRepository, useValue: repository },
    ],
  }).compile();
  return { service: module.get(CampaignsService), content, current, repository, userId };
}

const body = {
  campaignId: 'last-bell',
  contentVersion: '1.1.0',
  protagonist: { name: '  Mari\u0301a   Sol ', classId: 'cleric' },
};
const headers = ['Idempotency-Key', randomUUID()];

it('checks identity before processing an invalid creation', async () => {
  const { service, current, repository } = await serviceFixture();
  current.getCurrentUserId.mockRejectedValueOnce(
    new ForbiddenException({ code: 'DEV_ACCESS_DISABLED' }),
  );
  await expect(service.create(null, [])).rejects.toMatchObject({ status: 403 });
  expect(repository.creation).not.toHaveBeenCalled();
});

it('uses the same NFC name for storage and the ordered versioned fingerprint', async () => {
  const { service, repository, userId } = await serviceFixture();
  await service.create(body, headers);
  const expected = createHash('sha256')
    .update(JSON.stringify(['create-campaign-v1', 'last-bell', '1.1.0', 'María Sol', 'cleric']))
    .digest('hex');
  expect(repository.insert).toHaveBeenCalledOnce();
  const { run, hero } = repository.insert.mock.calls[0][0]();
  expect(run).toMatchObject({
    userId,
    creationKey: headers[1],
    creationFingerprint: expected,
    currentNodeId: 'flood',
    narrativeState: {
      schemaVersion: 1,
      variables: { 'sluice-choice': 'UNDECIDED', 'heard-report': false },
    },
  });
  expect(hero).toMatchObject({ name: 'María Sol', classId: 'cleric' });
});

it.each([
  ['  Mari\u0301a   Sol ', 'María Sol', 'cleric'],
  [' E\u0301loïse\u00a0 du\u2002Pont ', 'Éloïse du Pont', 'fighter'],
])(
  'replays the original C1 fingerprint for %s without consulting the current catalog',
  async (name, normalized, classId) => {
    const { service, repository, content } = await serviceFixture();
    const current = vi.spyOn(content, 'campaign');
    const id = randomUUID();
    const creationFingerprint = createHash('sha256')
      .update(JSON.stringify(['create-campaign-v1', 'last-bell', '1.0.0', normalized, classId]))
      .digest('hex');
    repository.creation.mockResolvedValueOnce({ id, creationFingerprint });
    const request = { ...body, contentVersion: '1.0.0', protagonist: { name, classId } };
    await expect(service.create(request, headers)).resolves.toStrictEqual({
      campaignRunId: id,
      created: false,
    });
    expect(current).not.toHaveBeenCalled();
    expect(repository.insert).not.toHaveBeenCalled();
  },
);

it.each([
  [
    databaseError({ ...cause, constraint: { index: 'characters_pkey' } }),
    500,
    'INTERNAL_SERVER_ERROR',
  ],
  [
    databaseError({ ...cause, constraint: { fields: ['user_id', 'creation_key'] } }),
    500,
    'INTERNAL_SERVER_ERROR',
  ],
  [databaseError(undefined, 'P1001'), 503, 'DATABASE_UNAVAILABLE'],
] as const)(
  'does not re-read a winner after an unrelated failure (%#)',
  async (error, status, code) => {
    const { service, repository } = await serviceFixture();
    repository.insert.mockRejectedValueOnce(error);
    await expect(service.create(body, headers)).rejects.toMatchObject({
      status,
      response: { code },
    });
    expect(repository.creation).toHaveBeenCalledTimes(1);
  },
);
