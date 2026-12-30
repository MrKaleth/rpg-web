import { expect, it, vi } from 'vitest';
import { campaignSchema, lastBell } from './campaigns.js';
import { ContentService, validateCampaigns } from './content.service.js';

it('separates the immutable campaign catalog from classic adventures', () => {
  const content = new ContentService();
  const definitions = content.campaigns();
  expect(definitions).toStrictEqual([
    {
      campaignId: 'last-bell',
      title: 'La última campanada',
      description: expect.stringMatching(/\S/),
      contentVersion: '1.1.0',
      rulesetVersion: 'xp-v1',
      progressionMode: 'XP',
      initialLevel: 1,
      levelCap: 2,
      maxSuccessions: 1,
      classes: ['fighter', 'cleric', 'wizard'],
    },
  ]);
  expect(content.campaign('last-bell')).toBe(definitions[0]);
  expect(content.savedCampaign('last-bell', '1.0.0')).toBe(lastBell);
  expect(Object.isFrozen(definitions)).toBe(true);
  expect(Object.isFrozen(definitions[0])).toBe(true);
  expect(Object.isFrozen(definitions[0].classes)).toBe(true);
  expect(Object.isFrozen(lastBell)).toBe(true);
  expect(Object.isFrozen(lastBell.classes)).toBe(true);
  expect(content.catalog().map((entry) => entry.adventureId)).toEqual([
    'training-ground',
    'goblin-hideout',
  ]);
});

it('continues reading the pinned edition after a change in availability', () => {
  const content = new ContentService();
  const next = { ...lastBell, contentVersion: '2.0.0' };
  validateCampaigns([next], [lastBell]);
  const current = vi.spyOn(content, 'campaigns').mockReturnValue([next]);
  expect(content.campaign('last-bell')).toBe(next);
  expect(content.savedCampaign('last-bell', '1.0.0')).toBe(lastBell);
  current.mockReturnValue([]);
  expect(() => content.campaign('last-bell')).toThrow(
    expect.objectContaining({ status: 404, response: { code: 'CAMPAIGN_NOT_FOUND' } }),
  );
  expect(content.savedCampaign('last-bell', '1.0.0')).toBe(lastBell);
});

it.each([
  ['unknown', '1.0.0'],
  ['last-bell', '0.9.9'],
  ['training-ground', '1.0.0'],
])('requires the exact saved campaign %s@%s', (id, version) => {
  const content = new ContentService();
  expect(() => content.savedCampaign(id, version)).toThrow(
    expect.objectContaining({ status: 500, response: { code: 'CAMPAIGN_STATE_INCONSISTENT' } }),
  );
});

const invalid = expect.objectContaining({ status: 500, response: { code: 'INVALID_CONTENT' } });

it('rejects duplicate selections and ambiguous historical versions', () => {
  const next = { ...lastBell, contentVersion: '2.0.0' };
  expect(() => validateCampaigns([lastBell, next], [])).toThrow(invalid);
  expect(() => validateCampaigns([lastBell], [lastBell])).toThrow(invalid);
  expect(() => validateCampaigns([next], [lastBell, lastBell])).toThrow(invalid);
});

it.each([
  { rulesetVersion: 'xp-v2' },
  { progressionMode: 'MILESTONE' },
  { initialLevel: 2 },
  { levelCap: 20 },
  { classes: ['bard'] },
  { adventureId: 'training-ground' },
])('rejects unsupported campaign settings in case %#', (change) => {
  expect(campaignSchema.safeParse({ ...lastBell, ...change }).success).toBe(false);
});

it.each([
  { title: '' },
  { description: ' ' },
  { campaignId: 'last bell' },
  { contentVersion: '1.0' },
  { maxSuccessions: -1 },
  { classes: [] },
  { classes: ['fighter', 'fighter'] },
] as const)('rejects invalid definitions in either catalog, case %#', (change) => {
  const entry = { ...lastBell, ...change };
  expect(() => validateCampaigns([entry], [])).toThrow(invalid);
  expect(() => validateCampaigns([], [entry])).toThrow(invalid);
});
