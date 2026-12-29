import { Test } from '@nestjs/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service.js';
import { CurrentUserService } from './current-user.service.js';

const findUnique = vi.fn();
let service: CurrentUserService;

beforeEach(async () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('DEV_USERNAME', undefined);
  findUnique.mockReset().mockResolvedValue({ id: 'configured-user-id' });
  const module = await Test.createTestingModule({
    providers: [
      CurrentUserService,
      { provide: PrismaService, useValue: { client: { user: { findUnique } } } },
    ],
  }).compile();
  service = module.get(CurrentUserService);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([
  [undefined, 'dev_player'],
  ['  ', 'dev_player'],
  ['  scout  ', 'scout'],
])('resolves only the configured user ID with DEV_USERNAME=%s', async (value, username) => {
  vi.stubEnv('DEV_USERNAME', value);
  await expect(service.getCurrentUserId()).resolves.toBe('configured-user-id');
  expect(findUnique).toHaveBeenCalledExactlyOnceWith({ where: { username }, select: { id: true } });
});

it('reports a missing user without creating one', async () => {
  findUnique.mockResolvedValue(null);
  await expect(service.getCurrentUserId()).rejects.toMatchObject({
    status: 404,
    response: { code: 'DEV_USER_NOT_FOUND' },
  });
});

it.each(['production', 'test', undefined])('blocks access before querying in %s', async (env) => {
  vi.stubEnv('NODE_ENV', env);
  await expect(service.getCurrentUserId()).rejects.toMatchObject({
    status: 403,
    response: { code: 'DEV_ACCESS_DISABLED' },
  });
  expect(findUnique).not.toHaveBeenCalled();
});
